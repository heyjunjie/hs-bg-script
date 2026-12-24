'use strict';
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqBrainTrinketSpecialists = () => require('./trinket-specialists');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqBrainTripleReward = () => require('./triple-reward');
const _reqBrainActivationSpellPayout = () => require('./activation-spell-payout');
const _reqBrainCopyEligibility = () => require('./copy-eligibility');
const openingDiscovery = require('./opening-trinket-discovery');
const {startHandRule,compassRace,eggPortraitClock}=require('./trinket-rule-value');
const eligible=e=>['SPELL','BATTLEGROUND_SPELL','MINION'].includes(e.tags?.CARDTYPE);
const acquiredWindows=new WeakMap();
const DISCARD_ALTAR='BG36_MagicItem_406',DISCARD_ALTAR_DBF=134319;
const RENDLE_LABEL='BG32_MagicItem_817';
const OPENING_FISH_POWER='TB_BaconShop_HP_105', OPENING_FISH='TB_BaconShop_HP_105t', NZOTH='TB_BaconShop_HERO_93';

function openingFishWindow(state, block, cards) {
 const {parser}=state, me=state.humanPlayer(), current=_reqDataCurrentVisibleState(),
  player=state.entities.get(me?.entityId), hero=state.entities.get(player?.tags.HERO_ENTITY),
  source=state.entities.get(block.entityId), game=state.entities.get(parser.gameEntityId);
 if(parser.clientBuild!==260747||parser.gameType!=='GT_BATTLEGROUNDS'||state.turn!==1||state.pendingChoice
  ||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(game?.tags.STEP)||!current.currentTag(game,'STEP')
  ||!['TRIGGER','POWER'].includes(block.type)||block.observation?.channel!=='PowerTaskList'
  ||!me||!current.currentTag(player,'HERO_ENTITY')||hero?.tags.CONTROLLER!==me.playerId||source?.tags.CONTROLLER!==me.playerId
  ||!current.visible(hero,{types:['HERO'],zones:['PLAY']})
  ||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']}))return null;
 const {parentOf,heroPowerOf}=require('../data/hero-parent'),
  heroCardId=parentOf(hero.cardId,parser.clientBuild)??hero.cardId;
 if(heroCardId!==NZOTH||heroPowerOf(heroCardId,parser.clientBuild)!==OPENING_FISH_POWER)return null;
 const season=require('../data/season-card-data').seasonCardData(parser.clientBuild),
  printedPower=season.card(OPENING_FISH_POWER), printedFish=season.card(OPENING_FISH),
  power=cards.getCard(OPENING_FISH_POWER,false), fish=cards.getCard(OPENING_FISH,false);
 if(power?.dbfId!==printedPower.dbfId||power.type!=='Hero_power'||power.text!==printedPower.text
  ||fish?.dbfId!==printedFish.dbfId||fish.type!=='Minion'||fish.text!==printedFish.text||fish.attack!==2||fish.health!==2)return null;
 const hand=[...state.entities.values()].filter(e=>e.tags.CONTROLLER===me.playerId&&e.tags.ZONE==='HAND'&&eligible(e));
 return {gameId:state.gameId,turn:state.turn,owner:me.playerId,frameId:block.frameId,streamId:block.streamId,epoch:block.epoch,
  heroEntityId:hero.id,heroCardId:hero.cardId,sourceEntityId:source.id,sourceCardId:source.cardId,sourceFrameType:block.type,
  dbfId:power.dbfId,requestedCount:1,rewardCardId:OPENING_FISH,timing:'opening-match',openingCompanion:true,
  startLine:block.observation.line,beforeHandEntityIds:hand.map(e=>e.id),beforeHandCount:hand.length,
  handMax:player.tags.MAXHANDSIZE??null};
}
function compassRewardRaces(entity,cardFor,race){
 const card=cardFor(entity.cardId),fact=_modDataCardCatalog.records[entity.cardId];
 return entity.tags.CARDTYPE==='MINION'&&card?.dbfId===fact?.identity.dbfId&&card?.type==='Minion'
  &&card.set==='Battlegrounds'&&card.races?.length&&(!race||card.races.includes(race)||card.races.includes('ALL'))
  ?card.races:null;
}
function openFlightReward(state,b,cards){
 if(b.type!=='TRIGGER'||b.observation?.channel!=='PowerTaskList')return null;
 const source=state.entities.get(b.entityId),owner=state.humanPlayer()?.playerId,
  step=state.entities.get(state.parser.gameEntityId)?.tags?.STEP,
  flight=require('./hero-resource-plan').flightStageBinding({playerId:owner},source,cards);
 if(!flight||state.turn%2!==1||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(step))return null;
 const inventory=_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,id=>cards.getCard(id,false)),
  intent=flight.stage===3?require('./hero-choice-opener').beginFlightReward(state,b,cards,flight,inventory):null;
 return {gameId:state.gameId,turn:state.turn,owner,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
  sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:flight.dbfId,requestedCount:flight.requestedCount??0,
  timing:'turn-start',startLine:b.observation.line,flightStage:flight,flightInventory:inventory,flightIntent:intent,
  beforeHandEntityIds:inventory.hand.map(e=>e.id),beforeHandCount:inventory.hand.length,handMax:inventory.handMax};
}
function flightRewardReceipt(state,context,completed,cards){
 const ledger=state.parser.lifeResourceLedger(),closed=ledger.identityFrames.find(f=>f.frameId===context.frameId
  &&f.entityId===context.sourceEntityId&&f.cardId===context.sourceCardId&&f.owner===context.owner
  &&f.type==='TRIGGER'&&f.line===context.startLine&&f.channel==='PowerTaskList'&&f.completed
  &&f.completedAtSource?.line===completed.line&&f.completedAtSource.channel===completed.channel);
 if(!closed||ledger.frames.some(f=>f.frameId===context.frameId)||ledger.streamId!==context.streamId
  ||ledger.epoch!==context.epoch||state.turn!==context.turn)return null;
 const {flightInventory,flightIntent,...observed}=context,flight=context.flightStage,
  row={type:'heroFlightReward',schema:'hero-flight-reward/v1',...observed,arrivals:[],burns:[],endLine:completed.line,
   status:'unobserved',actualGainConfirmed:false,trainingLabel:false,
   scope:'actual scheduled hero source reward; selection, current resource credit and arrival are separate; no future reward granted'};
 if(flight.rewardKind==='gold'){
  const payments=require('./scheduled-trinket-income').sourceIncomePayments(state,{sourceCardIds:[context.sourceCardId]})
   .filter(p=>p.source.frameId===context.frameId&&p.source.entityId===context.sourceEntityId),
   gain=payments.reduce((n,p)=>n+p.observedCurrentGoldGain,0),confirmed=payments.length>0&&gain===flight.nominalGold;
  row.goldReceipt={status:confirmed?'confirmed':payments.length?'observed-partial-credit':'unobserved',
   nominalGold:flight.nominalGold,observedCurrentGoldGain:payments.length?gain:null,actualGainConfirmed:confirmed,payments};
  row.actualGainConfirmed=confirmed;row.status=confirmed?'confirmed':payments.length?'partial':'unobserved';
 }else if(flight.stage===1){
  const ordinary=receipt(state,{...context,flightStage:null},completed,cards),cardFor=id=>cards.getCard(id,false);
  row.arrivals=(ordinary?.arrivals||[]).filter(a=>{const c=cardFor(a.cardId);
   return c?.set==='Battlegrounds'&&c.type==='Battleground_spell'&&c.cost===flight.spellCost;}).map(a=>{
    const e=state.entities.get(a.entityId),value=_reqDataCurrentVisibleState().currentTag(e,'COST')?e.tags.COST:null;
    return {...a,printedCost:cardFor(a.cardId).cost,currentCost:Number.isSafeInteger(value)?value:null};
   });
  const confirmed=row.arrivals.length===flight.requestedCount;
  row.handReceipt={status:confirmed?'confirmed':'unobserved',requestedCount:flight.requestedCount,
   observedCount:row.arrivals.length,entityIds:row.arrivals.map(a=>a.entityId),actualGainConfirmed:confirmed};
  row.actualGainConfirmed=confirmed;row.status=confirmed?'confirmed':'unobserved';
 }else if(flight.stage===3){
  const discovery=flightIntent&&require('./hero-choice-opener').flightRewardReceipt(state,flightIntent,cards);
  row.discoveryReceipt=discovery??null;row.actualGainConfirmed=discovery?.actualGainConfirmed===true;
  row.status=row.actualGainConfirmed?'confirmed':discovery?.selectionConfirmed?'selection-observed':'discovery-unobserved';
 }
 return row;
}
const HERO_COMBAT_REWARDS=new Set(['TB_BaconShop_HP_103','TB_BaconShop_HP_053','BG22_HERO_200p']);
function heroCombatPolicy(cardId,cardFor){
 if(cardId==='BG22_HERO_200p'){
  const card=cardFor(cardId),fixed=_modDataCardCatalog.records[cardId];
  return card?.dbfId===81572&&card.type==='Hero_power'&&card.set==='Battlegrounds'
   &&card.text===fixed.printed.templateText
   ?{dbfId:81572,summonRequired:false,timing:'friendly-death',phases:['recruit','combat'],rewardRace:'MECH',
     receiptType:'heroTriggeredReward',receiptSchema:'hero-triggered-reward/v1'}:null;
 }
 if(cardId==='TB_BaconShop_HP_103')return require('./deferred-hero-power-settlement').cardMatches(cardFor(cardId))
  ?{dbfId:66197,summonRequired:true,timing:'combat-start'}:null;
 if(cardId!=='TB_BaconShop_HP_053')return null;
 const card=cardFor(cardId),fixed=_modDataCardCatalog.records[cardId],
  profile=require('../data/effects').effectProfile(cardId,{getCard:cardFor}),plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
 return card?.id===cardId&&card.dbfId===60381&&card.dbfId===fixed.identity.dbfId
  &&card.type==='Hero_power'&&card.set==='Battlegrounds'&&card.cost===1&&fixed.printed.cost===1
  &&plain(card.text)===plain(fixed.printed.templateText)
  &&profile?.targetPolicy==='self-next-combat-copy'&&profile.effect?.kind==='copy-first-killed-next-combat'
  ?{dbfId:60381,summonRequired:false,timing:'combat-kill'}:null;
}
function openHeroCombatReward(state,b,cards,activeWindows,combatDeathObservation=null){
 const source=state.entities.get(b.entityId),owner=state.humanPlayer()?.playerId,
  cardFor=id=>cards?.getCard?.(id,false),ledger=state.parser.lifeResourceLedger(),policy=heroCombatPolicy(source?.cardId,cardFor);
 if(!policy||!['POWER','TRIGGER'].includes(b.type)
  ||!(policy.phases||['combat']).includes(state.phase)||b.observation?.channel!=='PowerTaskList'
  ||source.tags.CONTROLLER!==owner||!_reqDataCurrentVisibleState().visible(source,{types:['HERO_POWER'],zones:['PLAY']}))return null;
 const frame=ledger.frames.find(f=>f.frameId===b.frameId&&f.entityId===source.id&&f.cardId===source.cardId
  &&f.owner===owner&&f.type===b.type&&f.channel==='PowerTaskList'&&f.line===b.observation.line);
 if(!frame||[...activeWindows].some(w=>w.heroCombatReward&&w.gameId===state.gameId&&w.sourceEntityId===source.id
  &&w.streamId===b.streamId&&w.epoch===b.epoch))return null;
 return {gameId:state.gameId,turn:state.turn,owner,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
  sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:policy.dbfId,requestedCount:1,timing:policy.timing,summonRequired:policy.summonRequired,
  ...(policy.rewardRace?{rewardRace:policy.rewardRace,receiptType:policy.receiptType,receiptSchema:policy.receiptSchema,
   sourcePhase:state.phase,remainingBefore:_reqDataCurrentScriptSlots().read(source,1).value}:{}),
  heroCombatReward:true,startLine:b.observation.line,
  ...((state.parser.clientBuild===260747||state.parser.clientBuild===258741)&&state.parser.gameType==='GT_BATTLEGROUNDS'&&policy.summonRequired
   ?{rewardTier:state.snapshot()?.me?.hero?.tier??null}:{}),
  ...(source.cardId==='TB_BaconShop_HP_053'&&combatDeathObservation?{combatDeathObservation:structuredClone(combatDeathObservation)}:{}),
  heroAcquisition:{before:_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,cardFor),
   frame:{gameId:state.gameId,streamId:b.streamId,epoch:b.epoch,frameId:b.frameId,type:b.type,
    line:b.observation.line,entityId:source.id,cardId:source.cardId,owner}}};
}
function heroCombatReceipt(state,context,completed,cards){
 const ledger=state.parser.lifeResourceLedger(),frame=context.heroAcquisition.frame,
  sameSource=f=>f.frameId===frame.frameId&&f.entityId===frame.entityId&&f.cardId===frame.cardId
   &&f.owner===frame.owner&&f.type===frame.type&&f.channel==='PowerTaskList'&&f.line===frame.line,
  closed=ledger.identityFrames.find(f=>sameSource(f)&&f.completed&&f.completedAtSource?.channel==='PowerTaskList'
   &&f.completedAtSource.line===completed.line);
 if(state.gameId!==context.gameId||state.turn!==context.turn||ledger.streamId!==context.streamId||ledger.epoch!==context.epoch
  ||completed.channel!=='PowerTaskList'||!closed||ledger.frames.some(sameSource))return null;
 const arrivals=[],summons=[],cardFor=id=>cards?.getCard?.(id,false),current=_reqDataCurrentVisibleState(),
  p=context.heroAcquisition.before,existing=new Set(p.existingIds),
  season=state.parser.gameType==='GT_BATTLEGROUNDS'&&require('../data/season-card-data').seasonCardData(state.parser.clientBuild),
  facts=season?.catalog.records??_modDataCardCatalog.records,
  cause=z=>z.channel==='PowerTaskList'&&z.cardId&&z.line>context.startLine&&z.line<=completed.line&&z.causes?.some(sameSource),
  actualStats=e=>({attack:e.tags.ATK??null,maxHealth:e.tags.HEALTH??null,damage:e.tags.DAMAGE??null,
   currentHealth:Number.isSafeInteger(e.tags.HEALTH)&&Number.isSafeInteger(e.tags.DAMAGE)?e.tags.HEALTH-e.tags.DAMAGE:null});
 for(const e of state.entities.values()){
  const t=e.tags,snapshot=e.tagSnapshot;
  if(existing.has(e.id)||t.CONTROLLER!==context.owner||t.CREATOR!==context.sourceEntityId||t.CREATOR_DBID!==context.dbfId
   ||snapshot?.complete!==true||!['full','full-update'].includes(snapshot.kind)||snapshot.cardId!==e.cardId
   ||snapshot.channel!=='PowerTaskList'||snapshot.line<=context.startLine||snapshot.line>completed.line)continue;
  const observedTag=k=>{
   const source=e.tagSources?.[k];
   return source?.channel==='PowerTaskList'&&source.line>context.startLine&&source.line<=completed.line&&current.currentTag(e,k);
  };
  if(!['CONTROLLER','CARDTYPE','CREATOR','CREATOR_DBID'].every(observedTag))continue;
  const c=cardFor(e.cardId),f=facts[e.cardId];
  const minion=t.CARDTYPE==='MINION'&&c?.type==='Minion'&&c.set==='Battlegrounds'&&c.dbfId===f?.identity.dbfId;
  // A copied reward can be rendered as a spell. Its hand arrival is still
  // observable, while the printed wrapper proves no cast or minion stats.
  const overrideDbfId=t.OVERRIDECARDNAME,wrappedSpell=Boolean(season)&&context.timing==='combat-kill'
   &&t.CARDTYPE==='SPELL'&&c?.type==='Spell'&&Number.isSafeInteger(overrideDbfId)&&overrideDbfId>0
   &&t.MODULAR_ENTITY_PART_1===overrideDbfId&&t.OVERRIDECARDTEXTBUILDER===14
   &&['MODULAR_ENTITY_PART_1','OVERRIDECARDNAME','OVERRIDECARDTEXTBUILDER'].every(observedTag);
  if(!minion&&!wrappedSpell||context.rewardRace&&!c.races?.some(r=>r===context.rewardRace||r==='ALL'))continue;
  const moves=(e.zoneTransitions||[]).filter(cause),birth=e.publicBirthObservation,
   play=moves.find(z=>z.initial&&z.to==='PLAY'),hand=moves.find(z=>z.to==='HAND');
  if(minion&&play&&(!birth||birth.entityId===e.id&&birth.cardId===e.cardId&&birth.causes?.some(sameSource)))
   summons.push({entityId:e.id,cardId:e.cardId,line:play.line,frameId:context.frameId,
    evidence:birth?'public-minion-birth':'observed-full-update-play-birth',actualStats:actualStats(e)});
  if(hand)arrivals.push({entityId:e.id,cardId:e.cardId,line:hand.line,frameId:context.frameId,
   postArrivalZone:t.ZONE,...(minion?{actualStats:actualStats(e)}:{cardType:t.CARDTYPE,overrideDbfId})});
 }
 const inventory=_reqBrainActivationSpellPayout(),q=_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,cardFor),
  before={handCards:p.hand.map(inventory.handRow)},after={handCards:q.hand.map(inventory.handRow)},
  minionArrival=arrivals.length>0&&arrivals.every(row=>row.actualStats),
  acquired=minionArrival?_reqBrainTripleReward().verifyGeneratedAcquisition({sourceEntityId:context.sourceEntityId,
   sourceCardId:context.sourceCardId,owner:context.owner,requested:1,arrivals:arrivals.length,
   handBefore:before.handCards.slice().sort((a,b)=>a.id-b.id),handMax:p.handMax,heroCardId:p.generatedAcquisition.heroCardId},
  p,q,before,after,{creatorIds:[context.sourceEntityId],observedSourceFrame:frame,
   acceptCard:r=>arrivals.some(a=>a.entityId===r.id&&a.cardId===r.cardId)}):null,
  retained=arrivals.filter(a=>q.hand.some(e=>e.id===a.entityId&&e.cardId===a.cardId)),
  summonConfirmed=summons.length===1,handConfirmed=arrivals.length===1,
  matchingTier=!Object.hasOwn(context,'rewardTier')||Number.isInteger(context.rewardTier)
   &&facts[arrivals[0]?.cardId]?.printed.tier===context.rewardTier,
  combined=handConfirmed&&(!context.summonRequired||summonConfirmed&&summons[0].cardId===arrivals[0].cardId&&matchingTier),
  {heroAcquisition,...observedContext}=context,
  row={type:context.receiptType||'heroCombatReward',schema:context.receiptSchema||'hero-combat-reward/v1',...observedContext,arrivals,summons,burns:[],endLine:completed.line,
   status:combined?'confirmed':'partial',actualGainConfirmed:combined,trainingLabel:false,
   summonReceipt:{required:context.summonRequired,status:!context.summonRequired?'not-applicable':summonConfirmed?'confirmed':'unobserved',actualGainConfirmed:context.summonRequired&&summonConfirmed,
    observedCount:summons.length,entityIds:summons.map(e=>e.entityId)},
   handReceipt:{status:handConfirmed?'confirmed':'unobserved',actualGainConfirmed:handConfirmed,
    observedCount:arrivals.length,entityIds:arrivals.map(e=>e.entityId),retainedEntityIds:retained.map(e=>e.entityId)},
   ...(context.sourceCardId==='TB_BaconShop_HP_053'?{rewardConditions:{firstKilledIdentity:'unknown',originalVersionStats:'unknown'}}:{}),
   ...(context.rewardRace?{counterObservation:{before:context.remainingBefore,
    current:_reqDataCurrentScriptSlots().read(state.entities.get(context.sourceEntityId),1).value,
    thresholdHistory:'unknown'}}:{}),
   scope:context.summonRequired?'actual source-owned combat summon and HAND arrival independently; combined only for one matching card identity; random selection, overflow and missing outputs unknown'
    :context.rewardRace?'actual source-owned friendly-death HAND reward; current counters are observed separately and do not prove missing death history'
     :'actual source-owned combat HAND arrival only; first killed identity and original-version body stats unverified; overflow and missing outputs unknown'};
 if(acquired?.confirmed){
  row.generatedAcquisitionReceipt={...acquired,status:'confirmed',scope:'observed combat hero-power HAND arrival and native merge'};
  row.handReceipt.resultEntityIds=[...retained.map(e=>e.entityId),...acquired.goldenIds];
  for(const arrival of arrivals){const merge=acquired.merges.find(m=>m.consumedIds.includes(arrival.entityId));
   if(merge)arrival.mergedIntoEntityId=merge.goldenId;}
 }
 if(context.sourceCardId==='TB_BaconShop_HP_053'&&handConfirmed&&minionArrival){
  const observed=context.combatDeathObservation,c=observed?.context,death=observed?.firstDeath,
   validLine=n=>Number.isSafeInteger(n)&&n>0;
  if(c?.complete===true&&c.gameId===context.gameId&&c.turn===context.turn&&c.owner===context.owner
   &&c.streamId===context.streamId&&c.epoch===context.epoch
   &&Number.isSafeInteger(c.opponentOwner)&&c.opponentOwner>0&&c.opponentOwner!==context.owner
   &&Number.isSafeInteger(death?.entityId)&&death.entityId>0&&death.owner===c.opponentOwner
   &&death.streamId===context.streamId&&death.epoch===context.epoch
   &&validLine(c.startLine)&&validLine(death.line)&&death.line>c.startLine&&death.line<context.startLine
   &&death.cardId===arrivals[0].cardId){
   row.rewardConditions.firstKilledIdentity={status:'confirmed',...structuredClone(death),combatStartLine:c.startLine,
    sourceFrameId:context.frameId,arrivalEntityId:arrivals[0].entityId,
    evidence:'observed-first-enemy-PTL-death-before-source-frame-and-source-attributed-HAND'};
   row.scope='actual source-owned combat HAND arrival and matching first enemy death identity; original-version body stats, overflow and missing outputs remain unknown';
  }
 }
 return row;
}
function claimAcquisition(state,key){
 const seen=acquiredWindows.get(state);
 if(seen?.has(key))return false;
 if(!seen)acquiredWindows.set(state,new Set([key]));else seen.add(key);
 return true;
}

function selectedAcquisition(state,source,block,{equippedSlot=false}={}){
 const owner=state.humanPlayer()?.playerId;
 for(const choice of state.choiceHistory?.values()||[]){
  const result=choice.authoritativeResult;
  if(choice.gameId!==state.gameId||choice.turn!==state.turn||choice.playerId!==owner||!choice.choicesComplete
   ||choice.offerConflict||choice.clientConflict||choice.resultConflict||!result?.authoritative||result.count!==1)continue;
  const selectedId=result.selectedEntities?.[0],reference=result.selectedReferences?.find(r=>(r.entityId??r.id)===selectedId)
   ||choice.entityRefs?.find(r=>(r.entityId??r.id)===selectedId),index=choice.entityIds?.indexOf(selectedId),
   cardId=reference?.cardId||choice.cardIds?.[index];
  let changedSlot=false;
  if(equippedSlot&&choice.sourceEntityId===source.id){
   const equippedLine=['BG30_Trinket_1st','BG30_Trinket_2nd'].includes(choice.source)
    ?source.tagSources?.ZONE?.identityContinuity?.find(change=>change.from===choice.source&&change.to===source.cardId
     &&change.line===source.tagSnapshot?.line)?.line
    :state.trinketPurchaseReceipt(choice)?.equippedLine;
   changedSlot=equippedLine!=null&&equippedLine<block.observation.line;
  }
  if(cardId!==source.cardId||!(source.id===selectedId||source.tags.COPIED_FROM_ENTITY_ID===selectedId||changedSlot))continue;
  if(!_reqDataCurrentVisibleState().visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
  if(!claimAcquisition(state,[state.gameId,choice.id,source.id].join('/')))return null;
  return {choiceId:choice.id,selectedEntityId:selectedId,selectedCardId:cardId,
   sourceAcquisitionFrameId:block.frameId,sourceAcquisitionLine:block.observation.line};
 }
 return null;
}

function equippedGift(state,source,block){
 const ledger=state.parser.lifeResourceLedger(),parent=ledger.frames.at(-2),
  owner=state.humanPlayer()?.playerId,current=_reqDataCurrentVisibleState();
 if(block.effectIndex!==0||source.tags.CONTROLLER!==owner||source.tags.BACON_TRINKET!==1
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||!parent||parent.type!=='TRIGGER'||parent.channel!=='PowerTaskList'||parent.owner!==owner
  ||parent.entityId!==source.id||!['BG30_Trinket_1st','BG30_Trinket_2nd'].includes(parent.cardId))return null;
 const change=source.tagSources?.ZONE?.identityContinuity?.find(change=>
  change.from===parent.cardId&&change.to===source.cardId&&change.line===source.tagSnapshot.line
  &&change.line>parent.line&&change.line<block.observation.line);
 if(!change||!claimAcquisition(state,[ledger.streamId,ledger.epoch,source.id,change.line].join('/')))return null;
 return {scope:'equipped-slot-transition',selectionAuthority:'unobserved',equippedLine:change.line,
  sourceAcquisitionFrameId:block.frameId,sourceAcquisitionLine:block.observation.line};
}

const automaticMinionId=(rule,acquisition)=>rule.pool.fixedCardType==='Minion'?rule.pool.fixedCardId
 :acquisition?rule.initialMinionCardId:null;

function automaticGrantWindow(state,source,block,rule,startOfTurn){
 const current=_reqDataCurrentVisibleState();
 if(source.tags.BACON_TRINKET!==1||source.tags.SILENCED||source.tags.DORMANT
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 const acquisition=block.triggerKeyword==='TAG_NOT_SET'&&(rule.takeIndex===undefined||block.effectIndex===rule.takeIndex),
  effectiveSlot=acquisition&&rule.initialCountSlot!=null?rule.initialCountSlot:rule.countSlot,
  slot=effectiveSlot!=null&&Object.hasOwn(source.tags,'TAG_SCRIPT_DATA_NUM_'+effectiveSlot),
  fallbackCount=acquisition&&Number.isSafeInteger(rule.initialCount)?rule.initialCount:rule.count,
  count=slot?_reqDataCurrentScriptSlots().read(source,effectiveSlot).value:fallbackCount,
  requestedCount=count+Number(Boolean(acquisition&&rule.initialMinionCardId)),
  minionCardId=automaticMinionId(rule,acquisition);
 if(!Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(requestedCount))return null;
 const grant={...rule,count:requestedCount,...(minionCardId?{minionCardId}:{})};
 if(acquisition){
  const selection=selectedAcquisition(state,source,block,{equippedSlot:true})
   ||(rule.startIndex===null&&minionCardId?equippedGift(state,source,block):null);
  if(selection&&rule.startIndex===null&&minionCardId&&!claimAcquisition(state,
   [block.streamId,block.epoch,state.gameId,state.turn,source.id,'equipment-minion-grant'].join('/')))return null;
  return selection?{timing:'acquisition',selection,grant}:null;
 }
 const periodicClock=rule.clock&&require('./periodic-turn-start-resources').readCountdown(source,rule.clock);
 if(periodicClock&&(periodicClock.status!=='known'||periodicClock.remaining>1))return null;
 if(!startOfTurn||block.triggerKeyword!=='TRIGGER_VISUAL'&&!(periodicClock&&block.triggerKeyword==='2882')||rule.startIndex===null
  ||rule.startIndex!==undefined&&rule.startIndex!==block.effectIndex)return null;
 if(periodicClock)return {timing:'turn-start',grant,periodicClock:{remainingBefore:periodicClock.remaining,cadence:rule.clock.cadence}};
 const key=[block.streamId,block.epoch,state.gameId,state.turn,source.id,'automatic-grant-start'].join('/');
 return claimAcquisition(state,key)?{timing:'turn-start',grant}:null;
}

function automaticGrantCard(entity,grant,cardFor){
 const {pool}=grant,card=cardFor(entity.cardId),fact=_modDataCardCatalog.records[entity.cardId];
 if(!card||card.id!==entity.cardId||card.dbfId!==fact?.identity.dbfId||card.premium||fact.printed.rawTags.PREMIUM===1
  ||fact.identity?.form==='golden'||entity.cardId.endsWith('_G'))return false;
 if(grant.minionCardId===entity.cardId)return card.type==='Minion'&&entity.tags.CARDTYPE==='MINION';
 if(pool.fixedCardId)return entity.cardId===pool.fixedCardId&&card.type===pool.fixedCardType
  &&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE);
 if(pool.bounty)return ['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE)
  &&require('./bounty-supply').bountyBound(entity,cardFor);
 if(pool.keyword==='CHOOSE_ONE')return fact.printed.mechanics?.includes(pool.keyword)
  &&(card.type==='Minion'&&entity.tags.CARDTYPE==='MINION'
    ||card.type==='Battleground_spell'&&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE));
 if(Array.isArray(pool.spellCardIds))return pool.spellCardIds.includes(entity.cardId)
  &&card.type==='Spell'&&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE);
 if(pool.spellcraftSpell)return card.type==='Spell'&&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE)
  &&fact.printed.type==='SPELL'&&fact.printed.rawTags?.SPELL_SCHOOL===10&&!entity.cardId.endsWith('_Gt');
 if(card.type!=='Minion'||entity.tags.CARDTYPE!=='MINION')return false;
 if(pool.cardIds)return pool.cardIds.includes(entity.cardId);
 if(pool.mechanic&&Array.isArray(pool.races))return fact.printed.mechanics?.includes(pool.mechanic)===true
  &&card.mechanics?.includes(pool.mechanic)===true
  &&pool.races.every(race=>card.races?.includes(race)||card.races?.includes('ALL'));
 if(pool.family)return require('./sdk-end-turn').sdk(card).chromadrakeIds.includes(entity.cardId);
 if(pool.tier)return card.techLevel===pool.tier&&fact.printed.tier===pool.tier;
 return fact.printed.keywords?.includes(pool.keyword)===true;
}

function automaticGrantMatches(grant,rows){
 const minions=grant.minionCardId?rows.filter(row=>row.cardId===grant.minionCardId).length:0;
 return rows.length<=grant.count&&minions<=1
  &&(!grant.pool.bounty||rows.length-minions<=grant.count-Number(Boolean(grant.minionCardId)));
}

function originalCopyDefinition(cardId,cardFor,facts=_modDataCardCatalog.records){
 const card=cardFor(cardId),fact=facts[cardId];
 return fact&&fact.identity.dbfId===card?.dbfId&&_reqBrainCopyEligibility().battlegroundMinionDefinition(card)?card:null;
}

function originalBoardCopyTargets(board,cardFor,facts=_modDataCardCatalog.records){
 const {copyEligibility}=_reqBrainCopyEligibility(),targets=[];
 for(const body of board){
  if(!originalCopyDefinition(body.cardId,cardFor,facts))continue;
  const {golden}=copyEligibility(body,cardFor),normalId=facts[body.cardId].identity.normalId;
  const originalCardId=normalId&&facts[normalId]?.identity.goldenId===body.cardId
   &&originalCopyDefinition(normalId,cardFor,facts)?normalId:body.cardId;
  targets.push({entityId:body.id,cardId:body.cardId,originalCardId,golden});
 }
 return {targets,candidateCardIds:[...new Set(targets.flatMap(t=>[t.cardId,t.originalCardId]))]};
}

function originalCopyForm(entity,copy,cardFor){
 const {copyEligibility}=_reqBrainCopyEligibility(),current=_reqDataCurrentVisibleState(),
  {golden}=copyEligibility(entity,cardFor),targets=copy.targets.filter(t=>t.cardId===entity.cardId||t.originalCardId===entity.cardId),
  linked=current.currentTag(entity,'COPIED_FROM_ENTITY_ID')&&targets.find(t=>t.entityId===entity.tags.COPIED_FROM_ENTITY_ID),
  matching=linked?[linked]:targets;
 return {golden,targetGolden:matching.length&&matching.every(t=>t.golden===matching[0].golden)?matching[0].golden:null,
  ...(linked?{targetEntityId:linked.entityId}:{}),
  ...(golden===false&&matching.length&&matching.every(t=>t.golden===true)?{normalizedFromGolden:true}:{})};
}

function altarDiscardBatch(state,b,source,cardFor,owner){
 const current=_reqDataCurrentVisibleState(),definition=cardFor(DISCARD_ALTAR),
  parent=state.parser.lifeResourceLedger().frames.at(-2);
 if(b.triggerKeyword!=='TRIGGER_VISUAL'||b.effectIndex!==1||state.phase!=='recruit'
  ||source.tags.CONTROLLER!==owner||source.tags.BACON_TRINKET!==1
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||definition?.id!==DISCARD_ALTAR||definition.dbfId!==DISCARD_ALTAR_DBF
  ||definition.type!=='Battleground_trinket'||definition.set!=='Battlegrounds'
  ||definition.text!=='在你弃掉一张法术牌后，随机获取一张畸变怪。'
  ||!parent||parent.channel!=='PowerTaskList'||parent.owner!==owner
  ||!['PLAY','POWER','TRIGGER'].includes(parent.type))return null;
 const discards=[];
 for(const entity of state.entities.values()){
  const tags=entity.tags,affected=entity.tagSources?.LAST_AFFECTED_BY;
  if(tags.CONTROLLER!==owner||tags.LAST_AFFECTED_BY!==parent.entityId||entity.id===parent.entityId
   ||affected?.channel!=='PowerTaskList'||affected.line<=parent.line
   ||!['SPELL','BATTLEGROUND_SPELL'].includes(tags.CARDTYPE))continue;
  const move=entity.zoneTransitions?.findLast(z=>!z.initial&&z.cardId===entity.cardId
   &&z.channel==='PowerTaskList'&&z.from==='HAND'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(z.to)
   &&z.line>=affected.line&&z.line<b.observation.line&&z.causes?.some(f=>f.frameId===parent.frameId));
  if(move)discards.push({entityId:entity.id,cardId:entity.cardId,line:move.line});
 }
 return discards.length?{actorFrameId:parent.frameId,actorEntityId:parent.entityId,actorCardId:parent.cardId,
  startLine:parent.line,discards:discards.sort((a,b)=>a.line-b.line)}:null;
}

function openCombatSpell(state,b,source,owner,cardFor){
 if(b.type!=='TRIGGER'||state.phase!=='combat'||state.turn%2!==0||source.tags.CONTROLLER!==owner)return null;
 const native=require('../engine/adapters/engine-hand-arrival-adapter').randomHandSpellRule(source.cardId),
  deathrattle=b.triggerKeyword==='DEATHRATTLE',avenge=b.triggerKeyword==='AVENGE',
  drust=avenge&&require('../engine/combat-resources').DRUST_IDS.has(source.cardId);
 if(!drust&&!(deathrattle&&native?.method==='deathrattleSpawn'||avenge&&native?.combatOnly&&native.method==='avenge'))return null;
 const current=_reqDataCurrentVisibleState(),card=cardFor(source.cardId),
  fixed=_modDataCardCatalog.records[source.cardId];
 if(!current.visible(source,{types:['MINION'],zones:deathrattle?['PLAY','GRAVEYARD']:['PLAY']})||card?.dbfId!==fixed.identity.dbfId
  ||card.type!=='Minion'||card.set!=='Battlegrounds'||card.text!==fixed.printed.templateText)return null;
 const count=source.cardId.endsWith('_G')?2:1,
  spellcraft=native?.spellcraft===true?count:0,tavern=native?.tavern===false?0:count;
 const player=state.entities.get(state.humanPlayer()?.entityId),max=player?.tags.MAXHANDSIZE,
  observedCapacity=drust&&Number.isSafeInteger(max)&&current.currentTag(player,'MAXHANDSIZE'),
  before=observedCapacity?[...state.entities.values()].filter(e=>e.tags.CONTROLLER===owner&&e.tags.ZONE==='HAND').length:null,
  threshold=drust?_reqDataCurrentScriptSlots().read(source,1).value:null,
  progress=threshold>0&&current.currentTag(source,'SCORE_VALUE_2')?source.tags.SCORE_VALUE_2:null;
 return {gameId:state.gameId,turn:state.turn,owner,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
  sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:card.dbfId,requestedCount:spellcraft+tavern,
  startLine:b.observation.line,timing:deathrattle?'combat-deathrattle':'combat-avenge',combatSpell:{requested:{spellcraft,tavern},
   ...(native?.printedCost!=null?{printedCost:native.printedCost}:{}),
   ...(native?.minPrintedCost!=null?{minPrintedCost:native.minPrintedCost}:{}),
   ...(drust?{fixedCardId:require('./butchering').ID,threshold,progress,
    handBefore:observedCapacity?{count:before,max}:null}:{})}};
}

function combatSpellPayout(context,arrivals){
 const observedCount=arrivals.length;
 return {observedCount,actualGainConfirmed:observedCount>0,
  fullPayoutConfirmed:Object.entries(context.combatSpell.requested).every(([family,count])=>
   arrivals.filter(row=>row.resourceFamily===family).length===count)};
}

function observedAvengeCapacity(state,context,completed,arrivals,pending){
 const {threshold,progress,handBefore}=context.combatSpell;
 if(!(threshold>0)||!Number.isSafeInteger(progress))return null;
 const entity=state.entities.get(context.sourceEntityId),after=entity?.tags.SCORE_VALUE_2,source=entity?.tagSources?.SCORE_VALUE_2;
 if(entity?.cardId!==context.sourceCardId||source?.channel!=='PowerTaskList'||source.line<=context.startLine
  ||source.line>completed.line||!_reqDataCurrentVisibleState().currentTag(entity,'SCORE_VALUE_2'))return null;
 const completedCycle=progress===threshold-1&&after===0;
 if(!completedCycle&&after!==progress+1)return null;
 const room=handBefore?handBefore.max-handBefore.count:null;
 const withheld=completedCycle&&room===arrivals.length&&!pending.length?Math.max(0,context.requestedCount-room):0;
 return {threshold,before:progress,after,completedCycle,
  ...(handBefore?{handBefore,withheldAtCapacity:withheld}:{}),counterLine:source.line};
}

const copiedOfferIds=(state,rows)=>new Set(rows.map(r=>state.entities.get(r.entityId)?.tags.COPIED_FROM_ENTITY_ID).filter(Number.isSafeInteger));
function combatSpellReceipt(state,context,completed,cards){
 const catalog=_modDataCardCatalog.records,current=_reqDataCurrentVisibleState(),
  cause=f=>f.type==='TRIGGER'&&f.frameId===context.frameId&&f.entityId===context.sourceEntityId
   &&f.cardId===context.sourceCardId&&f.owner===context.owner,
  arrivals=[],pending=[];
 for(const e of state.entities.values()){
  const t=e.tags,s=e.tagSnapshot;
  if(t.CONTROLLER!==context.owner||t.CREATOR!==context.sourceEntityId||t.CREATOR_DBID!==context.dbfId
   ||context.combatSpell.fixedCardId&&e.cardId!==context.combatSpell.fixedCardId
   ||s?.complete!==true||s.cardId!==e.cardId||s.channel!=='PowerTaskList'
   ||s.line<=context.startLine||s.line>completed.line)continue;
  const c=cards.getCard(e.cardId,false),f=catalog[e.cardId];
  if(!f||c?.dbfId!==f.identity.dbfId||c.set!=='Battlegrounds'||c.text!==f.printed.templateText)continue;
  const family=c.spellSchool==='SPELLCRAFT'&&c.type==='Spell'&&t.CARDTYPE==='SPELL'
   &&[10,'SPELLCRAFT'].includes(t.SPELL_SCHOOL)?'spellcraft'
   :c.spellSchool==='TAVERN'&&c.type==='Battleground_spell'&&
    (t.CARDTYPE==='BATTLEGROUND_SPELL'||t.CARDTYPE==='SPELL'&&[9,'TAVERN'].includes(t.SPELL_SCHOOL))?'tavern':null;
  const {printedCost,minPrintedCost}=context.combatSpell;
  if(!context.combatSpell.requested[family]||printedCost!=null&&c.cost!==printedCost
   ||minPrintedCost!=null&&!(c.cost>=minPrintedCost))continue;
  const moves=(e.zoneTransitions||[]).filter(z=>z.cardId===e.cardId&&z.channel==='PowerTaskList'
   &&z.line>context.startLine&&z.line<=completed.line&&z.causes?.some(cause)),
   hand=moves.find(z=>z.to==='HAND'),birth=moves.find(z=>z.initial&&z.to==='SETASIDE'),
   known={entityId:e.id,cardId:e.cardId,resourceFamily:family,frameId:context.frameId};
  if(hand)arrivals.push({...known,line:hand.line,arrivalTurn:context.turn,postArrivalZone:t.ZONE,
   ...(printedCost!=null||minPrintedCost!=null?{printedCost:c.cost,currentCost:current.currentTag(e,'COST')?t.COST:null}:{}),
   ...(t.COPIED_FROM_ENTITY_ID?{copiedFromEntityId:t.COPIED_FROM_ENTITY_ID}:{})});
  else if(birth&&t.ZONE==='SETASIDE')pending.push({...known,line:birth.line,status:
   t.BACON_AWAITING_HAND_PROTECTED_SPAWN===1?'observed-protected-wait':'observed-setaside'});
 }
 const copiedOffers=copiedOfferIds(state,[...arrivals,...pending]),
  waiting=pending.filter(row=>!copiedOffers.has(row.entityId));
 const capacity=observedAvengeCapacity(state,context,completed,arrivals,waiting);
 return {type:'combatSpellArrival',schema:'combat-spell-arrival/v1',...context,arrivals,pending:waiting,burns:[],
  endLine:completed.line,...combatSpellPayout(context,arrivals),
  ...(capacity?{avengeProgress:capacity}:{}),
  status:arrivals.length?'observed-arrival':waiting.length?'observed-setaside':capacity?.withheldAtCapacity?'hand-full-no-arrival'
   :capacity&&!capacity.completedCycle?'avenge-counter-advanced':'arrival-unobserved',
  trainingLabel:false,scope:'observed combat trigger and hand receipts; next-recruit presence is separate'};
}

function combatSpellAvailableOnRecruit(source,card,turn){
 return turn%2===1&&turn>source.turn&&(card.resourceFamily==='tavern'||turn===source.turn+1);
}

function heldCombatSpell(state,source,card){
 const entity=state.entities.get(card.entityId),current=_reqDataCurrentVisibleState();
 return entity?.cardId===card.cardId&&entity.tags.CONTROLLER===source.owner
  &&current.visible(entity,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']});
}

function closedHandPlay(state,source,card,block){
 if(block.type!=='PLAY'||block.channel!=='PowerTaskList'||!block.completed||block.lost||block.owner!==source.owner
  ||block.streamId!==source.streamId||block.epoch!==source.epoch||state.gameId!==source.gameId
  ||state.phase!=='recruit'||card.entityId!==block.entityId||card.cardId!==block.cardId||!(card.line<block.line))return null;
 const entity=state.entities.get(card.entityId),endLine=block.completedAtSource.line;
 if(entity?.cardId!==card.cardId||entity.tags.CONTROLLER!==source.owner)return null;
 const transfer=entity.zoneTransitions?.find(z=>!z.initial&&z.cardId===card.cardId&&z.channel===block.channel
  &&z.from==='HAND'&&['PLAY','SECRET'].includes(z.to)&&z.line>block.line&&z.line<=endLine
  &&z.causes?.some(f=>f.frameId===block.frameId));
 if(!transfer)return null;
 return {entityId:card.entityId,cardId:card.cardId,turn:state.turn,
  playFrameId:block.frameId,startLine:block.line,line:transfer.line,endLine,
  targetId:block.targetId||null,playedZone:transfer.to,actorConfidence:'unknown'};
}

function closedCombatSpellUse(state,source,block){
 const card=source.arrivals.find(e=>e.entityId===block.entityId&&e.cardId===block.cardId);
 if(!card||!combatSpellAvailableOnRecruit(source,card,state.turn))return null;
 const use=closedHandPlay(state,source,card,block);
 return use?{...use,resourceFamily:card.resourceFamily}:null;
}

function open(state,b,cards,activeWindows=[],combatDeathObservation=null){
 if(state.entities.get(b.entityId)?.cardId===OPENING_FISH_POWER)return openingFishWindow(state,b,cards);
 if(HERO_COMBAT_REWARDS.has(state.entities.get(b.entityId)?.cardId))return openHeroCombatReward(state,b,cards,activeWindows,combatDeathObservation);
 if(require('./hero-resource-plan').flightStagePolicy(state.entities.get(b.entityId)?.cardId,cards))return openFlightReward(state,b,cards);
 if(!['TRIGGER','PLAY'].includes(b.type)||b.observation?.channel!=='PowerTaskList')return null;
 const source=state.entities.get(b.entityId);
 if(!source)return null;
 const me=state.humanPlayer(),cardFor=id=>cards?.getCard?.(id,false),
  step=state.entities.get(state.parser.gameEntityId)?.tags?.STEP;
 const scroll=require('./hand-transform-lifecycle');
 if(source.cardId===scroll.SCROLL_ANOMALY){
  const rule=scroll.scrollGiftRule(cardFor);
  if(!rule||b.type!=='TRIGGER'||state.turn%2!==1||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(step)
   ||source.tags.CONTROLLER!==me?.playerId||!_reqDataCurrentVisibleState()
    .visible(source,{types:['BATTLEGROUND_ANOMALY'],zones:['PLAY']}))return null;
  const before=[...state.entities.values()].filter(e=>e.tags.CONTROLLER===me.playerId&&e.tags.ZONE==='HAND'&&eligible(e));
  return {gameId:state.gameId,turn:state.turn,owner:me.playerId,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
   sourceEntityId:source.id,sourceCardId:source.cardId,...rule,timing:'turn-start',scrollGift:true,
   startLine:b.observation.line,beforeHandEntityIds:before.map(e=>e.id),beforeHandCount:before.length,
   handMax:state.entities.get(me.entityId)?.tags?.MAXHANDSIZE??null};
 }
 if(state.phase==='combat'&&['AVENGE','DEATHRATTLE'].includes(b.triggerKeyword)){
  const combatSpell=openCombatSpell(state,b,source,me?.playerId,cardFor);
  if(combatSpell||b.triggerKeyword==='AVENGE')return combatSpell;
 }
 const minion=source.tags.CARDTYPE==='MINION';
 if(minion){
  const rule=require('../data/current-spellcraft').nativeHandRule(source.cardId,cardFor),current=_reqDataCurrentVisibleState(),
   onPlay=b.type==='PLAY'&&state.phase==='recruit',atStart=b.type==='TRIGGER'&&b.triggerKeyword==='TRIGGER_VISUAL'
    &&state.turn%2===1&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(step);
  if(rule?.sourceType==='MINION'&&(onPlay||atStart)
   &&source.tags.CONTROLLER===me?.playerId
   &&current.visible(source,{types:['MINION'],zones:onPlay?['HAND']:['PLAY']})){
   const hand=[...state.entities.values()].filter(e=>eligible(e)&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===me.playerId);
   return {gameId:state.gameId,turn:state.turn,owner:me.playerId,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
    sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:rule.dbfId,requestedCount:rule.count,
    timing:onPlay?'on-play':'turn-start',spellcraft:rule.spellcraft,sourceFrameType:b.type,minionSpellcraft:true,
    startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id),beforeHandCount:hand.length,
    handMax:state.entities.get(me.entityId)?.tags?.MAXHANDSIZE??null};
  }
 }
 if(b.type!=='TRIGGER')return null;
 if(source.cardId===RENDLE_LABEL)return openRendleTransfer(state,b,source,me,step,cardFor);
 const lockboxPortrait=require('./lockbox-portrait');
 if(source.cardId===lockboxPortrait.ID)return lockboxPortrait.open(state,b,source,cards,()=>selectedAcquisition(state,source,b,{equippedSlot:true}));
 const endResources=require('./end-turn-trinket-resources');
 if(source.cardId===endResources.MEMORY_ORB){
  if(state.phase!=='recruit'||state.turn%2!==1||step!=='MAIN_END'||b.triggerKeyword!=='END_OF_TURN_TRIGGER'||b.effectIndex!==0)return null;
  const bound=endResources.inspect(state.currentEntity?.(source)??source,me?.playerId,cardFor);
  if(!bound)return null;
  const {globalInfo}=require('../bg-extras').currentPlayerGlobals(state,{playerId:me.playerId,
   fields:['TavernSpellsCastThisGame','LastTavernSpellDbfId']}),
   memoryOrb=endResources.orbCopyTarget({gameId:state.gameId,turn:state.turn,playerId:me.playerId,globalInfo,
    globalInfoKnownFields:Object.keys(globalInfo),lastTavernSpell:require('./tavern-spell-turn-progress').latestCast(state)},source,cardFor),
   hand=[...state.entities.values()].filter(e=>e.tags.CONTROLLER===me.playerId&&e.tags.ZONE==='HAND');
  return {gameId:state.gameId,turn:state.turn,owner:me.playerId,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
   sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:bound.rule.dbfId,requestedCount:bound.count,timing:'turn-end',memoryOrb,
   startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id),beforeHandCount:hand.length,
   handMax:state.entities.get(me.entityId)?.tags?.MAXHANDSIZE??null};
 }
 const blade=step==='MAIN_END'&&state.phase==='recruit'&&['BG36_MagicItem_810','BG36_MagicItem_810t'].includes(source.cardId)
  ?endResources.inspect(state.currentEntity?.(source)??source,me?.playerId,cardFor):null;
 // Effect index 2 belongs to the carrier's attached periodic gift.
 const endSpell=step==='MAIN_END'&&b.triggerKeyword==='END_OF_TURN_TRIGGER'&&b.effectIndex!==2
   ?require('./end-turn-strategy').oneCostSpellSource(source,cardFor,me?.playerId):null;
 const seasonSupply=(minion||source.cardId===require('./season15/battlecruiser-offers').bunker)
  &&require('./season15/end-turn-supply').sourceRule(state,b,state.currentEntity?.(source)??source,me,step);
 const gilding=require('./end-turn-cycle').gildingSupply.payoutSource(source,me?.playerId,cardFor,b,step);
 const altar=source.cardId===DISCARD_ALTAR&&altarDiscardBatch(state,b,source,cardFor,me?.playerId);
 if(source.cardId===DISCARD_ALTAR&&!altar)return null;
 const seafood=['BG32_336','BG32_336_G'].includes(source.cardId)&&source.tags.CARDTYPE==='MINION'&&source.tags.ZONE==='GRAVEYARD'&&b.triggerKeyword==='DEATHRATTLE';
 const parrot=['BG36_763','BG36_763_G'].includes(source.cardId)&&source.tags.CARDTYPE==='MINION'&&source.tags.ZONE==='PLAY'&&b.triggerKeyword==='TRIGGER_VISUAL';
 if(!seafood&&!parrot&&!endSpell&&!seasonSupply&&(source.tags.CARDTYPE!=='BATTLEGROUND_TRINKET'||source.tags.ZONE!=='PLAY'))return null;
 if(parrot&&state.parser.clientBuild===260747&&state.parser.gameType==='GT_BATTLEGROUNDS'){
  const current=_reqDataCurrentVisibleState(),remaining=_reqDataCurrentScriptSlots().read(source,1).value;
  if(b.type!=='TRIGGER'||state.phase!=='combat'||source.tags.CONTROLLER!==me?.playerId
   ||!current.visible(source,{types:['MINION'],zones:['PLAY']})
   ||source.tags.BACON_MISSION!==1||!current.currentTag(source,'BACON_MISSION')||!(remaining>0))return null;
  const hand=[...state.entities.values()].filter(e=>eligible(e)&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===me.playerId);
  return {gameId:state.gameId,turn:state.turn,owner:me.playerId,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
   sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:cardFor(source.cardId)?.dbfId,
   requestedCount:source.cardId.endsWith('_G')?2:1,timing:'damage-threshold',
   parrotMission:{remainingBefore:remaining},startLine:b.observation.line,
   beforeHandEntityIds:hand.map(e=>e.id),beforeHandCount:hand.length,handMax:state.entities.get(me.entityId)?.tags?.MAXHANDSIZE??null};
 }
 const countdown=source.cardId===_reqBrainTrinketSpecialists().trinketSpellResource.ID&&_reqBrainTrinketSpecialists().trinketSpellResource.inspect(source,me?.playerId,cardFor);
 if(countdown&&[...activeWindows].some(w=>w.acquisitionOrigin==='spell-countdown'&&w.gameId===state.gameId
  &&w.sourceEntityId===source.id&&w.streamId===b.streamId&&w.epoch===b.epoch))return null;
 const reward=seafood&&require('./end-turn-strategy').knownBattlecryResource(source,cardFor);
 const definition=parrot&&_modDataCardCatalog.records[source.cardId],c=parrot&&cardFor(source.cardId);
 const link=require('./wandering-spell-link'),paired=source.cardId===link.PAIR_TRINKET&&link.pairedTrinketRule(cardFor),
  pairedAcquire=paired&&b.effectIndex===0&&b.triggerKeyword==='TAG_NOT_SET';
 if(paired&&!pairedAcquire&&!(state.turn%2===1&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(step)
  &&b.triggerKeyword==='TRIGGER_VISUAL'))return null;
 const acquisitionRule=startHandRule(source.cardId,cardFor,{acquisition:true}),
  fixedTavernSpell=acquisitionRule?.fixedTavernSpell,
  fixedTiming=fixedTavernSpell&&_reqBrainTrinketSpecialists().wisdomSupply.supplyTiming(source,b,state.turn,step);
 if(fixedTavernSpell&&(!fixedTiming||acquisitionRule.fixedInitialOnly&&fixedTiming!=='acquisition'))return null;
 const fixedSelection=acquisitionRule?.fixedInitialOnly?selectedAcquisition(state,source,b,{equippedSlot:true}):null;
 if(acquisitionRule?.fixedInitialOnly&&!fixedSelection)return null;
 if(acquisitionRule?.battlecryBonus&&(b.effectIndex!==1||b.triggerKeyword!=='TAG_NOT_SET'))return null;
 const boardCopy=acquisitionRule?.originalBoardCopy===true,
  equippedSlotGift=boardCopy||acquisitionRule?.acquisitionOnly&&acquisitionRule.rewardCardId!=null,
  compass=acquisitionRule?.compass===true,startOfTurn=state.turn%2===1&&['MAIN_READY','MAIN_START_TRIGGERS'].includes(step),
  automaticGrant=acquisitionRule?.automaticGrant,
  automaticWindow=automaticGrant&&source.tags.CONTROLLER===me?.playerId?automaticGrantWindow(state,source,b,automaticGrant,startOfTurn):null,
  acquisition=acquisitionRule?.acquisitionOnly&&(!boardCopy||b.triggerKeyword==='TAG_NOT_SET')
   ?selectedAcquisition(state,source,b,{equippedSlot:equippedSlotGift})
     ||(equippedSlotGift&&b.triggerKeyword==='TAG_NOT_SET'?equippedGift(state,source,b):null)
   :compass&&b.triggerKeyword==='TAG_NOT_SET'?selectedAcquisition(state,source,b,{equippedSlot:true}):null;
 const trinketRule=acquisitionRule?.acquisitionOnly&&!acquisition
   ?(acquisitionRule.eggPortrait?.cadence||boardCopy?startHandRule(source.cardId,cardFor):null):acquisitionRule,
  eggRepeat=trinketRule?.eggPortrait?.cadence&&!acquisition;
 if((eggRepeat||boardCopy&&!acquisition)&&!(startOfTurn&&b.triggerKeyword==='TRIGGER_VISUAL'&&source.tags.BACON_TRINKET===1
  &&_reqDataCurrentVisibleState().visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})))return null;
 const bladeRule=blade&&{dbfId:blade.rule.dbfId,count:1};
 const rule=altar?{dbfId:DISCARD_ALTAR_DBF,count:1}:paired||gilding||endSpell||seasonSupply||bladeRule||(parrot?(c?.dbfId===definition.identity.dbfId&&c?.text===definition.printed.templateText?{dbfId:c.dbfId,count:source.cardId.endsWith('_G')?2:1}:null):seafood?(reward?.cardId==='BG32_337'?{dbfId:cardFor(source.cardId).dbfId,count:reward.count}:null):countdown?{dbfId:cardFor(source.cardId).dbfId,count:1}:trinketRule);
 if(!rule||source.tags.CONTROLLER!==me?.playerId||automaticGrant&&!automaticWindow)return null;
 if(compass&&!acquisition&&!(startOfTurn&&b.triggerKeyword==='TRIGGER_VISUAL'))return null;
 if(rule.spellcraft){
  const current=_reqDataCurrentVisibleState();
  if(state.turn%2!==1||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(step)||b.triggerKeyword!=='TRIGGER_VISUAL'
   ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||source.tags.BACON_TRINKET!==1||source.tags.BACON_SPELLCRAFT_ID!==rule.spellcraft.dbfId
   ||!current.currentTag(source,'BACON_SPELLCRAFT_ID'))return null;
 }
 const factory=rule.factory===true,factoryInitial=factory&&b.triggerKeyword==='TAG_NOT_SET',
  selectedDbfId=factory&&!factoryInitial?_reqDataCurrentScriptSlots().read(source,1).value:null;
 if(factory&&(!_reqDataCurrentVisibleState().visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||source.tags.BACON_TRINKET!==1||state.turn%2!==1||!factoryInitial&&!(startOfTurn&&b.triggerKeyword==='TRIGGER_VISUAL'
   &&Number.isSafeInteger(selectedDbfId)&&selectedDbfId>0)))return null;
 const isAcquisition=pairedAcquire||rule.acquisitionOnly||compass&&!!acquisition||factoryInitial;
 const timing=automaticWindow?.timing??fixedTiming??(altar?'discard-trigger':blade||gilding||endSpell||seasonSupply?'turn-end':isAcquisition?'acquisition':countdown?'spell-countdown':parrot?'damage-threshold':seafood?'deathrattle':['MAIN_READY','MAIN_START_TRIGGERS'].includes(step)?'turn-start':'source-trigger');
 const hand=[...state.entities.values()].filter(e=>eligible(e)&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===me.playerId);
 return {gameId:state.gameId,turn:state.turn,owner:me.playerId,frameId:b.frameId,streamId:b.streamId,epoch:b.epoch,
  sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:rule.dbfId,requestedCount:automaticWindow?.grant.count??rule.count,timing,...(factory?{factory:true,factoryInitial,selectedDbfId,
   acquisitionOrigin:factoryInitial?'factory-discovery':'factory-selected-copy',startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(rule.spellcraft?{spellcraft:rule.spellcraft,startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(altar?{discardBatch:altar,startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(compass?{compass:{selectedRace:compassRace(source,cardFor)},startLine:b.observation.line,
   ...(acquisition?{selection:acquisition}:{})}:{}),
  ...(endSpell?{printedCost:endSpell.printedCost}:{}),
  ...(seasonSupply?{seasonSupply:seasonSupply.seasonSupply,startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(blade?{magneticBlade:{attack:blade.attack,health:blade.health},startLine:b.observation.line,
   beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(paired?{pairedTavernSpells:true,startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(automaticWindow?{automaticGrant:automaticWindow.grant,startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id),
   ...(automaticWindow.periodicClock?{periodicClock:automaticWindow.periodicClock}:{}),
   ...(automaticWindow.selection?{selection:automaticWindow.selection}:{}),
   ...(automaticWindow.grant.minionCardId?{automaticMinion:{before:_reqBrainTripleReward().captureSelectedAcquisition(state,cardFor),
    frame:{gameId:state.gameId,streamId:b.streamId,epoch:b.epoch,frameId:b.frameId,type:b.type,line:b.observation.line,
     entityId:source.id,cardId:source.cardId,owner:me.playerId}}}:{})}:{}),
  ...(fixedTavernSpell?{fixedTavernSpell,startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id),
   ...(fixedSelection?{selection:fixedSelection}:{})}:{}),
  ...(gilding?{gildingSupply:{remainingBefore:gilding.remaining,cadence:gilding.cadence},rewardCardId:gilding.rewardCardId,
   startLine:b.observation.line,beforeHandEntityIds:hand.map(e=>e.id)}:{}),
  ...(countdown?{acquisitionOrigin:'spell-countdown',nagaAcquisition:{
   before:_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,cardFor),
   maxTier:require('./spell-runtime-context').fromState(state,cardFor)?.tier,
   frame:{gameId:state.gameId,streamId:b.streamId,epoch:b.epoch,frameId:b.frameId,type:b.type,line:b.observation.line,
    entityId:source.id,cardId:source.cardId,owner:me.playerId}}}:{}),
  ...(rule.acquisitionOnly||eggRepeat||boardCopy||factory&&!factoryInitial?{acquisitionOrigin:factory?'factory-selected-copy':eggRepeat?'egg-portrait-turn-start'
   :boardCopy&&!acquisition?'original-board-copy-turn-start':'selected-trinket-reward',
   ...(acquisition?{acquisitionOnly:true,selection:acquisition}:{}),rewardCardId:rule.rewardCardId,
   ...(rule.battlecryBonus?{battlecryBonus:true}:{}),
   ...(rule.eggPortrait?{eggPortrait:eggRepeat?eggPortraitClock(source,rule):rule.eggPortrait}:{}),
   ...(boardCopy?{originalBoardCopy:originalBoardCopyTargets(state.minionsOf(me.playerId,'PLAY'),cardFor)}:{}),
   beforeHandEntityIds:hand.map(e=>e.id),startLine:b.observation.line,
   giftAcquisition:{before:_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,cardFor),
    frame:{gameId:state.gameId,streamId:b.streamId,epoch:b.epoch,frameId:b.frameId,type:b.type,line:b.observation.line,
     entityId:source.id,cardId:source.cardId,owner:me.playerId}}}:{}),
  beforeHandCount:hand.length,handMax:state.entities.get(me.entityId)?.tags?.MAXHANDSIZE??null};
}

const transferRow=entity=>({id:entity.id,cardId:entity.cardId,controller:entity.tags.CONTROLLER,zone:entity.tags.ZONE});
function openRendleTransfer(state,block,source,me,step,cardFor){
 const timing=block.effectIndex===1&&block.triggerKeyword==='TAG_NOT_SET'?'acquisition'
  :block.effectIndex===2&&block.triggerKeyword==='END_OF_TURN_TRIGGER'&&step==='MAIN_END'?'turn-end':null;
 const shopOwner=state.botPlayer()?.playerId,owner=me?.playerId;
 if(!timing||state.phase!=='recruit'||shopOwner==null||shopOwner===owner)return null;
 const resources=require('./end-turn-trinket-resources'),bound=resources.inspect(state.currentEntity?.(source)??source,owner,cardFor);
 if(!bound)return null;
 const visible=_reqDataCurrentVisibleState().visible;
 const shop=[...state.entities.values()].filter(e=>e.tags.CONTROLLER===shopOwner&&eligible(e)&&e.tags.ZONE==='PLAY'),
  known=shop.every(e=>visible(e,{types:['MINION','SPELL','BATTLEGROUND_SPELL'],zones:['PLAY']}))
   ?resources.highestTavernStock(shop,cardFor):null,
  stock=shop.map(transferRow),highestStockEntityIds=known?.highest.map(e=>e.id)??null,
  before=known?.highest.some(e=>e.tags.CARDTYPE==='MINION')?_reqBrainTripleReward().captureSelectedAcquisition(state,cardFor):null,
  frame={gameId:state.gameId,streamId:block.streamId,epoch:block.epoch,frameId:block.frameId,type:block.type,line:block.observation.line,
   entityId:source.id,cardId:source.cardId,owner};
 return {gameId:state.gameId,turn:state.turn,owner,frameId:block.frameId,streamId:block.streamId,epoch:block.epoch,
  sourceEntityId:source.id,sourceCardId:source.cardId,dbfId:bound.rule.dbfId,requestedCount:1,timing,
  startLine:block.observation.line,highestStockEntityIds,highestTier:known?.tier??null,
  handMax:state.entities.get(me.entityId)?.tags?.MAXHANDSIZE??null,
  beforeHandCount:[...state.entities.values()].filter(e=>e.tags.CONTROLLER===owner&&e.tags.ZONE==='HAND').length,
  rendleTransfer:{shopOwner,stock,before,frame}};
}

function rendleTransferReceipt(state,context,completed,cards){
 const ledger=state.parser.lifeResourceLedger();
 if(state.turn!==context.turn||completed.channel!=='PowerTaskList'||ledger.lost
  ||ledger.streamId!==context.streamId||ledger.epoch!==context.epoch)return null;
 const {rendleTransfer:{shopOwner,stock},...observation}=context;
 const current=_reqDataCurrentVisibleState();
 const fresh=(entity,key)=>{
  const source=entity.tagSources?.[key];
  return current.currentTag(entity,key)&&source?.channel==='PowerTaskList'
   &&source.line>context.startLine&&source.line<=completed.line;
 };
 const ending=stock.flatMap(old=>{
  const entity=state.entities.get(old.id);
  return entity?.cardId===old.cardId?[entity]:[];
 });
 const observed=ending.flatMap(entity=>{
  if(entity.tags.CONTROLLER!==context.owner
   ||entity.tags.LAST_AFFECTED_BY!==context.sourceEntityId
   ||!['CONTROLLER','LAST_AFFECTED_BY'].every(key=>fresh(entity,key)))return [];
  const move=entity.zoneTransitions?.findLast(z=>z.cardId===entity.cardId&&z.from==='PLAY'&&z.to==='HAND'
   &&z.channel==='PowerTaskList'&&z.line>context.startLine&&z.line<=completed.line
   &&z.causes?.some(f=>f.frameId===context.frameId&&f.entityId===context.sourceEntityId&&f.cardId===context.sourceCardId&&f.owner===context.owner));
  return move?[{entityId:entity.id,cardId:entity.cardId,line:move.line,frameId:context.frameId}]:[];
 });
 const after={handCards:ending.filter(e=>e.tags.ZONE==='HAND').map(transferRow),
  shopCards:ending.filter(e=>e.tags.CONTROLLER===shopOwner&&e.tags.ZONE==='PLAY').map(transferRow)};
 const complete=observed.length===context.requestedCount&&context.highestStockEntityIds?.includes(observed[0].entityId),
  direct=complete&&require('./hand-known-spells')
  .verifyShopTransfer({owner:context.owner,shopOwner,rows:observed},{shopCards:stock},after)==='confirmed';
 const checkers=nestedCopyCheckers(ledger,context);
 const merge=complete&&!direct&&context.rendleTransfer.before&&checkers.length
  ?verifyCopyMerge(state,context,observed[0],cards,{tripleCheckerFrames:checkers}):null,
  confirmed=direct||merge?.confirmed===true;
 const row={type:'trinketHandArrival',schema:'trinket-hand-arrival/v1',...observation,shopOwner,endLine:completed.line,
  arrivalTurn:state.turn,rendle:true,
  arrivals:confirmed?observed:[],burns:[],observedCount:confirmed?observed.length:0,
  status:confirmed?'observed-arrival':!context.highestStockEntityIds?'stock-tier-unobserved':!stock.length?'tavern-stock-empty'
   :context.handMax!=null&&context.beforeHandCount>=context.handMax?'hand-full-no-arrival':'arrival-unobserved',
  actualGainConfirmed:confirmed,trainingLabel:false,scope:'highest-tier source-linked same-entity transfer from tavern'};
 return merge?.confirmed?withPassiveMerge(row,merge,'same stock entity entered hand and was consumed by a native triple'):row;
}

function magneticBladeArrival(entity,context,completed,cards,current){
 const definition=cards.getCard(entity.cardId,false),fact=_modDataCardCatalog.records[entity.cardId],
  {attack,health}=context.magneticBlade;
 return !context.beforeHandEntityIds.includes(entity.id)
  &&current.visible(entity,{types:['MINION'],zones:['HAND']})
  &&definition?.dbfId===fact?.identity.dbfId&&fact?.printed.name==='卫星'
  &&definition.text===fact.printed.text&&require('./magnetic-effects').simpleMagnetic(definition)
  &&entity.tags.ATK===attack&&entity.tags.HEALTH===health
  &&['CREATOR','CREATOR_DBID','ATK','HEALTH'].every(key=>{
   const tag=entity.tagSources?.[key];
   return current.currentTag(entity,key)&&tag?.channel==='PowerTaskList'&&tag.line>context.startLine&&tag.line<=completed.line;
  });
}

// SETASIDE offer/proxy identities are not hand arrivals. A nested source
// trigger owns its own creations; do not also count its parent frame.
function receipt(state,context,completed,cards){
 if(!context||!completed||state.gameId!==context.gameId)return null;
 if(context.openingCompanion){
  const ledger=state.parser.lifeResourceLedger(), player=state.entities.get(state.humanPlayer()?.entityId),
   hero=state.entities.get(context.heroEntityId),source=state.entities.get(context.sourceEntityId);
  if(ledger.lost||ledger.streamId!==context.streamId||ledger.epoch!==context.epoch||state.turn!==context.turn
   ||completed.channel!=='PowerTaskList'||completed.line<=context.startLine
   ||player?.tags.HERO_ENTITY!==context.heroEntityId||hero?.cardId!==context.heroCardId
   ||hero.tags.CONTROLLER!==context.owner||source?.cardId!==context.sourceCardId||source.tags.CONTROLLER!==context.owner)return null;
 }
 if(context.heroCombatReward)return heroCombatReceipt(state,context,completed,cards);
 if(context.flightStage)return flightRewardReceipt(state,context,completed,cards);
 if(context.combatSpell)return combatSpellReceipt(state,context,completed,cards);
 if(context.rendleTransfer)return rendleTransferReceipt(state,context,completed,cards);
 if(context.parrotMission){
  const source=state.entities.get(context.sourceEntityId),current=_reqDataCurrentVisibleState(),
   counter=source?.tagSources?.TAG_SCRIPT_DATA_NUM_1;
  if(state.turn!==context.turn||completed.channel!=='PowerTaskList'||source?.cardId!==context.sourceCardId
   ||source.tags.CONTROLLER!==context.owner||source.tags.TAG_SCRIPT_DATA_NUM_1!==0
   ||!current.currentTag(source,'TAG_SCRIPT_DATA_NUM_1')||counter?.channel!=='PowerTaskList'
   ||counter.line<=context.startLine||counter.line>completed.line)return null;
 }
 let initialSelection;
 if(context.factory){
  const ledger=state.parser.lifeResourceLedger();
  if(ledger.lost||ledger.streamId!==context.streamId||ledger.epoch!==context.epoch||state.turn!==context.turn
   ||completed.channel!=='PowerTaskList')return null;
  if(context.factoryInitial){
   initialSelection=[...state.choiceHistory.values()].filter(h=>h.source===context.sourceCardId&&h.sourceEntityId===context.sourceEntityId
    &&h.turn===context.turn).map(h=>openingDiscovery.selection(state,h,null,id=>cards.getCard(id,false)))
    .find(row=>row?.frameId===context.frameId&&row.rememberedDbfId!=null);
   if(!initialSelection||initialSelection.actualGainConfirmed||initialSelection.arrivals?.length)return null;
   context={...context,selectedDbfId:initialSelection.rememberedDbfId};
  }
 }
 const {nagaAcquisition,giftAcquisition,automaticMinion,...observedContext}=context,
  altar=context.discardBatch,boardCopy=context.originalBoardCopy,current=_reqDataCurrentVisibleState(),
  arrivals=[],burns=[],pending=pendingProtected(state,cards).filter(e=>e.frameId===context.frameId&&e.sourceEntityId===context.sourceEntityId
   &&(!context.factory||e.selectedDbfId===context.selectedDbfId)
   &&(!initialSelection||e.entityId===initialSelection.selectedEntityId||e.tags.COPIED_FROM_ENTITY_ID===initialSelection.selectedEntityId)
   &&(!boardCopy||boardCopy.candidateCardIds.includes(e.cardId))).map(e=>{
   if(!boardCopy)return e;
   const cardFor=id=>cards.getCard(id,false),definition=originalCopyDefinition(e.cardId,cardFor);
   return {...e,printedStats:{attack:definition.attack,health:definition.health},originalCopyForm:originalCopyForm(e,boardCopy,cardFor)};
  });
 if(initialSelection&&pending.length!==1)return null;
 let nested=false;
 const giftRole=cardId=>{
  if(context.factory){
   const card=cards.getCard(cardId,false);
   return card?.dbfId===context.selectedDbfId&&openingDiscovery.factoryProduct(context.sourceCardId,card)?'remembered-minion':null;
  }
  if(cardId===context.rewardCardId)return 'fixed-minion';
  if(!context.battlecryBonus)return null;
  const c=cards.getCard(cardId,false),f=_modDataCardCatalog.records[cardId];
  return c?.id===cardId&&c.dbfId===f?.identity.dbfId&&c.set==='Battlegrounds'&&c.type==='Minion'
   &&c.mechanics?.includes('BATTLECRY')?'battlecry-minion':null;
 };
 if(context.gildingSupply){
  const source=state.entities.get(context.sourceEntityId),slots=_reqDataCurrentScriptSlots();
  if(state.turn!==context.turn||completed.channel!=='PowerTaskList'||source?.cardId!==context.sourceCardId
   ||source.tags.CONTROLLER!==context.owner||slots.read(source,1).value!==context.gildingSupply.cadence
   ||!slots.currentUpdate(source,'TAG_SCRIPT_DATA_NUM_1',context.startLine,completed.line))return null;
 }
 if((context.scrollGift||context.magneticBlade||context.memoryOrb)&&(state.turn!==context.turn||completed.channel!=='PowerTaskList'))return null;
 if(context.periodicClock){
  const source=state.entities.get(context.sourceEntityId),slots=_reqDataCurrentScriptSlots(),
   clock=require('./periodic-turn-start-resources').readCountdown(source,context.automaticGrant.clock);
  if(state.turn!==context.turn||completed.channel!=='PowerTaskList'||source?.cardId!==context.sourceCardId
   ||source.tags.CONTROLLER!==context.owner||clock.remaining!==context.periodicClock.cadence
   ||!slots.currentUpdate(source,'TAG_SCRIPT_DATA_NUM_1',context.startLine,completed.line))return null;
  const key=[context.streamId,context.epoch,context.gameId,context.turn,context.sourceEntityId,'automatic-grant-start'].join('/');
  if(!claimAcquisition(state,key))return null;
 }
 if(context.memoryOrb){
  const ledger=state.parser.lifeResourceLedger();
  if(ledger.lost||ledger.streamId!==context.streamId||ledger.epoch!==context.epoch)return null;
 }
 if(altar&&(state.turn!==context.turn||state.phase!=='recruit'||completed.channel!=='PowerTaskList'
  ||state.parser.lifeResourceLedger().streamId!==context.streamId||state.parser.lifeResourceLedger().epoch!==context.epoch))return null;
 for(const e of initialSelection?[]:state.entities.values()){
  if(!eligible(e)||context.timing==='damage-threshold'&&e.cardId!=='BG28_830'||context.timing==='deathrattle'&&e.cardId!=='BG32_337'
   ||context.parrotMission&&context.beforeHandEntityIds.includes(e.id)
   ||context.openingCompanion&&(e.cardId!==context.rewardCardId||context.beforeHandEntityIds.includes(e.id)
    ||!current.visible(e,{types:['MINION'],zones:['HAND']})
    ||!['CREATOR','CREATOR_DBID'].every(tag=>current.currentTag(e,tag)&&e.tagSources?.[tag]?.channel==='PowerTaskList'
      &&e.tagSources[tag].line>context.startLine&&e.tagSources[tag].line<=completed.line))
   ||context.seasonSupply&&(context.beforeHandEntityIds.includes(e.id)||!require('./season15/end-turn-supply').isPoolCard(e,context.seasonSupply))
   ||context.memoryOrb&&(e.cardId!==context.memoryOrb.cardId||!['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE)
    ||context.beforeHandEntityIds.includes(e.id))
   ||(context.scrollGift||context.pairedTavernSpells)&&context.beforeHandEntityIds.includes(e.id)
   ||context.pairedTavernSpells&&cards.getCard(e.cardId,false)?.type!=='Battleground_spell'
   ||context.fixedTavernSpell&&(!isFixedTavernSpell(e,context.fixedTavernSpell)||context.beforeHandEntityIds.includes(e.id))
   ||context.gildingSupply&&(e.cardId!==context.rewardCardId||context.beforeHandEntityIds.includes(e.id))
   ||giftAcquisition&&(!boardCopy&&!giftRole(e.cardId)||context.beforeHandEntityIds.includes(e.id))
   ||context.spellcraft&&(e.cardId!==context.spellcraft.cardId||e.tags.CARDTYPE!=='SPELL'
    ||![10,'SPELLCRAFT'].includes(e.tags.SPELL_SCHOOL)||context.beforeHandEntityIds.includes(e.id))
   ||e.tags.CREATOR!==context.sourceEntityId||(context.seasonSupply?.bunker
    ?!context.seasonSupply.bunker.dbfIds.includes(e.tags.CREATOR_DBID):e.tags.CREATOR_DBID!==context.dbfId)
   ||context.automaticGrant&&(context.beforeHandEntityIds.includes(e.id)||!automaticGrantCard(e,context.automaticGrant,id=>cards.getCard(id,false)))
   ||context.magneticBlade&&!magneticBladeArrival(e,context,completed,cards,current))continue;
  let rewardRaces;
  if(context.compass||altar){
   rewardRaces=compassRewardRaces(e,id=>cards.getCard(id,false),altar?'ABERRATION':context.compass.selectedRace);
   if(!rewardRaces)continue;
  }
  if(altar&&(context.beforeHandEntityIds.includes(e.id)
   ||!current.visible(e,{types:['MINION'],zones:['HAND','GRAVEYARD']})
   ||!['CREATOR','CREATOR_DBID'].every(key=>current.currentTag(e,key)&&e.tagSources?.[key]?.channel==='PowerTaskList'
    &&e.tagSources[key].line>context.startLine&&e.tagSources[key].line<=completed.line)))continue;
  if(context.printedCost!=null){
   const definition=cards.getCard(e.cardId,false);
   if(definition?.spellSchool!=='TAVERN'||definition.type!=='Battleground_spell'||definition.cost!==context.printedCost)continue;
  }
  if(context.selectedDbfId!=null&&_modDataCardCatalog.records[e.cardId]?.identity.dbfId!==context.selectedDbfId)continue;
  const original=boardCopy&&e.tags.CARDTYPE==='MINION'&&boardCopy.candidateCardIds.includes(e.cardId)
   ?originalCopyDefinition(e.cardId,id=>cards.getCard(id,false)):null;
  if(boardCopy&&!original)continue;
  for(const move of e.zoneTransitions||[]){
   const receiptCardId=context.scrollGift?context.rewardCardId:e.cardId;
   if(move.channel!=='PowerTaskList'||move.cardId!==receiptCardId||move.line>completed.line
    ||(giftAcquisition||context.openingCompanion||context.automaticGrant||context.spellcraft||context.compass||altar||context.scrollGift||context.gildingSupply||context.pairedTavernSpells||context.fixedTavernSpell||context.magneticBlade||context.memoryOrb||context.seasonSupply)&&move.line<=context.startLine
    ||altar&&!move.causes?.some(f=>f.frameId===altar.actorFrameId&&f.entityId===altar.actorEntityId
     &&f.cardId===altar.actorCardId&&f.owner===context.owner))continue;
   const sourceFrames=(move.causes||[]).filter(f=>f.type===(context.sourceFrameType??'TRIGGER')
    &&f.entityId===context.sourceEntityId&&f.cardId===context.sourceCardId&&f.owner===context.owner);
   if(!sourceFrames.some(f=>f.frameId===context.frameId))continue;
   if(sourceFrames.at(-1).frameId!==context.frameId&&context.acquisitionOrigin!=='spell-countdown'){nested=true;continue;}
   if(e.tags.CONTROLLER!==context.owner)continue;
   if(giftAcquisition||context.memoryOrb||e.cardId===context.automaticGrant?.minionCardId){
    const snapshot=e.tagSnapshot,created=e.zoneTransitions?.find(z=>z.initial&&z.cardId===e.cardId
     &&z.channel==='PowerTaskList'&&z.line>=snapshot?.line&&z.line<=move.line
     &&z.causes?.some(f=>f.frameId===context.frameId&&f.entityId===context.sourceEntityId&&f.cardId===context.sourceCardId)),
     freshUpdate=snapshot?.kind==='full-update'&&['CREATOR','CREATOR_DBID'].every(key=>{
      const tag=e.tagSources?.[key];
      return tag?.cardId===e.cardId&&tag.channel==='PowerTaskList'&&tag.line>=snapshot.line&&tag.line<=completed.line;
     });
    if(snapshot?.cardId!==e.cardId||snapshot.kind!=='full'&&!freshUpdate||snapshot.complete!==true
     ||snapshot.channel!=='PowerTaskList'||snapshot.line<=context.startLine||!created)continue;
   }
   const row={entityId:e.id,cardId:receiptCardId,line:move.line,frameId:context.frameId,
    ...(context.battlecryBonus?{giftRole:giftRole(e.cardId)}:{}),
    ...(rewardRaces?{rewardRaces}:{}),
    ...(context.printedCost!=null?{printedCost:context.printedCost,
     currentCost:_reqDataCurrentVisibleState().currentTag(e,'COST')?e.tags.COST:null}:{}),
    ...(context.fixedTavernSpell||context.memoryOrb||context.automaticGrant&&e.tags.CARDTYPE!=='MINION'
     ?{currentCost:current.currentTag(e,'COST')?e.tags.COST??null:null}:{}),
    ...(context.openingCompanion?{actualStats:{
     attack:Number.isSafeInteger(e.tags.ATK)&&current.currentTag(e,'ATK')?e.tags.ATK:null,
     health:Number.isSafeInteger(e.tags.HEALTH)&&current.currentTag(e,'HEALTH')?e.tags.HEALTH:null}}:{}),
    ...(context.magneticBlade?{actualStats:{attack:e.tags.ATK,health:e.tags.HEALTH}}:{}),
    ...(giftAcquisition?{postArrivalZone:e.tags.ZONE,actualStatsBasis:'source-frame-close',
    actualStats:{attack:e.tags.ATK??null,maxHealth:e.tags.HEALTH??null,damage:e.tags.DAMAGE??null,
     currentHealth:Number.isSafeInteger(e.tags.HEALTH)&&Number.isSafeInteger(e.tags.DAMAGE)?e.tags.HEALTH-e.tags.DAMAGE:null}}:{}),
    ...(original?{printedStats:{attack:original.attack,health:original.health},originalCopyForm:originalCopyForm(e,boardCopy,id=>cards.getCard(id,false))}:{}),
    ...(e.tags.COPIED_FROM_ENTITY_ID?{copiedFromEntityId:e.tags.COPIED_FROM_ENTITY_ID}:{})};
   if(move.to==='HAND'&&!arrivals.some(a=>a.entityId===e.id))arrivals.push(row);
   if(move.to==='GRAVEYARD'&&['SETASIDE',null].includes(move.from)&&Number.isInteger(context.handMax)&&context.handMax>0&&context.beforeHandCount===context.handMax
     &&!arrivals.some(a=>a.entityId===e.id))burns.push(row);
  }
 }
 // A chosen SETASIDE offer is retired after its physical copied reward is
 // created. That retired offer is not a second card lost to full-hand burn.
 const copiedOffers=copiedOfferIds(state,[...arrivals,...pending]);
 for(let i=burns.length-1;i>=0;i--)if(copiedOffers.has(burns[i].entityId))burns.splice(i,1);
 if(context.factory&&arrivals.length+burns.length+pending.length>context.requestedCount)return null;
 if(!arrivals.length&&!burns.length&&!pending.length&&nested)return null;
 if(context.acquisitionOrigin==='spell-countdown'&&!arrivals.length&&!burns.length)return null;
 const seafood=context.timing==='deathrattle',parrot=context.timing==='damage-threshold',endSpell=context.timing==='turn-end'&&!context.magneticBlade;
 if(parrot&&!arrivals.length&&!burns.length)return null;
 if(context.compass&&!arrivals.length&&!burns.length&&!pending.length)return null;
 const row={type:context.scrollGift?'scrollHandArrival':context.minionSpellcraft?'spellcraftHandArrival':endSpell?'endTurnSpellArrival':parrot?'parrotDamageReward':seafood?'seafoodDeathrattleArrival':'trinketHandArrival',
  schema:context.scrollGift?'scroll-hand-arrival/v1':context.minionSpellcraft?'spellcraft-hand-arrival/v1':endSpell?'end-turn-spell-arrival/v1':parrot?'parrot-damage-reward/v1':seafood?'seafood-deathrattle-arrival/v1':'trinket-hand-arrival/v1',...observedContext,arrivals,burns,...(pending.length?{pending}:{}),endLine:completed.line,
  status:arrivals.length?'observed-arrival':burns.length?'observed-overflow'
   :pending.length?'observed-protected-wait':context.handMax!=null&&context.beforeHandCount>=context.handMax?'hand-full-no-arrival':'arrival-unobserved',trainingLabel:false};
 if(context.openingCompanion){
  const key=[context.gameId,context.owner,context.sourceCardId,context.timing].join('/');
  if(arrivals.length>1||arrivals.length===1&&!claimAcquisition(state,key))return null;
  row.type='openingHeroCompanionArrival';
  row.schema='opening-hero-companion-arrival/v1';
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length===1;
  row.scope='same opening power frame and actual owned hand entity; deployment and combat trigger remain separate';
 }
 if(context.spellcraft||context.scrollGift){
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length===context.requestedCount;
  row.scope=context.scrollGift?'observed anomaly source hand arrival; evolution and casting are separate'
   :'observed current source-linked Spellcraft hand arrival; cast and effect require separate receipts';
 }
 if(context.parrotMission){
  row.parrotMission={...context.parrotMission,remainingAfter:0};
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length>0;
  row.fullPayoutConfirmed=arrivals.length===context.requestedCount;
 }
 if(context.compass){
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length>0;
  row.fullPayoutConfirmed=arrivals.length===context.requestedCount;
  row.scope='actual Compass source hand arrivals; pending type assignment supplies no inferred deck or reward';
 }
 if(context.pairedTavernSpells){
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length===context.requestedCount;
  row.scope='actual received Tavern spells; the active discard pairing is observed independently';
 }
 if(context.fixedTavernSpell){
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length===context.requestedCount;
  row.scope='source-linked fixed Tavern spell arrival; later play or discard effects are separate';
 }
 if(context.automaticGrant){
  const matched=automaticGrantMatches(context.automaticGrant,[...arrivals,...pending,...burns]),
   incoming=automaticMinion&&arrivals.find(a=>a.cardId===context.automaticGrant.minionCardId);
  if(incoming&&matched&&state.entities.get(incoming.entityId)?.tags.ZONE!=='HAND'){
   const checkers=nestedCopyCheckers(state.parser.lifeResourceLedger(),context);
   const merge=checkers.length&&verifyCopyMerge(state,context,incoming,cards,{tripleCheckerFrames:checkers},
    arrivals.filter(a=>a.entityId!==incoming.entityId));
   if(merge?.confirmed)Object.assign(row,withPassiveMerge(row,merge,'fixed minion grant consumed by a same-source native triple'));
   else row.arrivals=arrivals.filter(a=>a.entityId!==incoming.entityId);
  }
  row.observedCount=row.arrivals.length;
  row.actualGainConfirmed=matched&&row.observedCount>0;
  row.fullPayoutConfirmed=row.actualGainConfirmed&&row.observedCount===context.requestedCount;
  if(automaticMinion)row.arrivalTurn=state.turn;
  if(context.periodicClock)row.periodicClock={...context.periodicClock,remainingAfter:context.periodicClock.cadence,resetConfirmed:true};
 }
 if(context.magneticBlade){
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length===context.requestedCount;
  row.scope='source-linked Magnetic Satellite in hand with the observed payout stats';
 }
 if(altar){
  const handAfter=[...state.entities.values()].filter(e=>eligible(e)&&e.tags.ZONE==='HAND'&&e.tags.CONTROLLER===context.owner),
   afterIds=new Set(handAfter.map(e=>e.id)),retained=context.beforeHandEntityIds.every(id=>afterIds.has(id)),
   arrivalConfirmed=retained&&arrivals.length===1&&!burns.length&&afterIds.has(arrivals[0].entityId)
    &&handAfter.length===context.beforeHandCount+1,
   full=retained&&Number.isInteger(context.handMax)&&context.beforeHandCount===context.handMax&&handAfter.length===context.handMax;
  row.afterHandCount=handAfter.length;
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivalConfirmed;
  row.status=arrivalConfirmed?'observed-arrival':full&&!arrivals.length&&burns.length===1?'observed-overflow'
   :full&&!arrivals.length&&!burns.length?'hand-full-no-arrival':'arrival-unobserved';
  row.scope='actual altar trigger and discarded spell batch; each source-owned hand arrival or full-hand result is observed separately';
 }
 if(context.seasonSupply){
  if(state.parser.clientBuild!==260747||state.turn!==context.turn||arrivals.length>context.requestedCount)return null;
  if(context.seasonSupply.bunker&&!context.seasonSupply.bunker.explicit&&!arrivals.length&&!burns.length)return null;
  const expected=Number.isSafeInteger(context.handMax)?Math.min(context.requestedCount,Math.max(0,context.handMax-context.beforeHandCount)):null;
  if(context.seasonSupply.type==='MINION'){
   row.type='endTurnMinionArrival';row.schema='end-turn-minion-arrival/v1';
  }
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length>0;
  row.fullPayoutConfirmed=expected!==null&&arrivals.length===expected;
  row.scope='current turn-end source and owned pool arrivals; downstream merge and play are separate';
 }else if(endSpell){
  row.observedCount=arrivals.length;
  row.actualGainConfirmed=arrivals.length>0;
  row.scope=context.gildingSupply?'source-linked fixed Gilding spell arrival and observed cadence reset'
   :'source-linked hand arrivals; printed restriction and observed current costs';
  if(context.gildingSupply)row.gildingSupply={...context.gildingSupply,remainingAfter:context.gildingSupply.cadence};
 }
 if(context.memoryOrb){
  if(arrivals.length+burns.length>context.requestedCount)return null;
  row.fullPayoutConfirmed=arrivals.length===context.requestedCount;
  if(context.memoryOrb.status==='none')row.status='no-tavern-spell';
  if(context.memoryOrb.status==='unobserved')row.status='copy-target-unobserved';
  row.scope='owned copy marker and fresh source-linked Tavern spells in hand; costs are observed on each copy';
 }
 if(giftAcquisition){
  const inventory=_reqBrainActivationSpellPayout(),p=giftAcquisition.before,
   q=_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,id=>cards?.getCard?.(id,false)),
   before={handCards:p.hand.map(inventory.handRow)},after={handCards:q.hand.map(inventory.handRow)},
   expected={sourceEntityId:context.sourceEntityId,sourceCardId:context.sourceCardId,owner:context.owner,
    requested:context.requestedCount,arrivals:arrivals.length,handBefore:before.handCards.slice().sort((a,b)=>a.id-b.id),
    handMax:p.handMax,heroCardId:p.generatedAcquisition.heroCardId},
   acquired=arrivals.length?_reqBrainTripleReward().verifyGeneratedAcquisition(expected,p,q,before,after,
    {creatorIds:[context.sourceEntityId],observedSourceFrame:giftAcquisition.frame,
     ...(boardCopy||context.factory?{selectedArrivals:arrivals.map(({entityId,cardId,line})=>({entityId,cardId,arrivalLine:line}))}:{}),
     acceptCard:r=>r.cardType==='MINION'&&(boardCopy?boardCopy.candidateCardIds.includes(r.cardId):Boolean(giftRole(r.cardId)))}):null,
   retained=arrivals.filter(e=>q.hand.some(r=>r.id===e.entityId&&r.cardId===e.cardId)),
   giftRoles=context.battlecryBonus?new Set(arrivals.map(e=>e.giftRole)):null,
   confirmed=arrivals.length===context.requestedCount&&(!context.factory||!pending.length&&!burns.length)&&(!giftRoles||giftRoles.size===2)
    &&(retained.length===arrivals.length||acquired?.confirmed===true),
   entityIds=acquired?.confirmed?[...retained.map(e=>e.entityId),...acquired.goldenIds]:retained.map(e=>e.entityId);
  const received={status:confirmed?'confirmed':'unobserved',actualGainConfirmed:confirmed,sourceEntityId:context.sourceEntityId,
   ...(context.selection?{choiceId:context.selection.choiceId}:{}),rewardCardId:context.rewardCardId,requestedCount:context.requestedCount,
   observedCount:arrivals.length,entityIds,
   resultCardIds:entityIds.map(id=>state.entities.get(id).cardId),
   scope:context.factory?'remembered Factory card; actual hand arrival or native merge':boardCopy?'source-linked original friendly minion copy; form and target evidence are recorded separately'
    :context.acquisitionOnly?'source-linked equipped trinket gift and actual HAND arrival; native merge requires actual golden and consumed originals; stats are observed totals at source-frame close'
    :'observed egg portrait turn-start trigger and actual HAND arrival'};
  if(context.acquisitionOnly)row.acquisitionReceipt=received;
  else row.periodicReceipt=received;
  if(boardCopy||context.factory){row.actualGainConfirmed=received.actualGainConfirmed;row.observedCount=received.observedCount;}
  if(context.factory)row.arrivalTurn=state.turn;
  if(acquired?.confirmed&&(!context.factory||confirmed)){
   row.generatedAcquisitionReceipt={...acquired,status:'confirmed',scope:context.factory?'remembered Factory card, transient HAND arrival and native merge':boardCopy?'observed original board copy, transient HAND arrival and native merge':context.acquisitionOnly
    ?'observed selected trinket gift, transient normal HAND arrival and native merge'
    :'observed egg portrait turn-start gift, transient normal HAND arrival and native merge'};
   received.goldenEntityIds=acquired.goldenIds;received.consumedIds=acquired.consumedIds;
   for(const arrival of arrivals){const merge=acquired.merges.find(m=>m.consumedIds.includes(arrival.entityId));
    if(merge)arrival.mergedIntoEntityId=merge.goldenId;}
  }
 }
 if(nagaAcquisition&&arrivals.length){
  const inventory=_reqBrainActivationSpellPayout(),p=nagaAcquisition.before,
   q=_reqBrainTrinketSpecialists().trinketSpellResource.capture(state,id=>cards?.getCard?.(id,false)),
   before={handCards:p.hand.map(inventory.handRow)},after={handCards:q.hand.map(inventory.handRow)},
   expected={sourceEntityId:context.sourceEntityId,sourceCardId:context.sourceCardId,owner:context.owner,
    requested:context.requestedCount,arrivals:arrivals.length,handBefore:before.handCards.slice().sort((a,b)=>a.id-b.id),
    handMax:p.handMax,heroCardId:p.generatedAcquisition.heroCardId},
   acquired=_reqBrainTripleReward().verifyGeneratedAcquisition(expected,p,q,before,after,
    {creatorIds:[context.sourceEntityId],observedSourceFrame:nagaAcquisition.frame,
     acceptCard:r=>{const c=_modDataCardCatalog.records[r.cardId]?.printed;
      return r.cardType==='MINION'&&c?.type==='MINION'&&c.set==='BATTLEGROUNDS'&&Number.isSafeInteger(c.tier)
       &&c.tier>=1&&c.tier<=nagaAcquisition.maxTier&&(c.races||[]).some(t=>t==='NAGA'||t==='ALL');}});
  row.arrivalTurn=state.turn;
  if(acquired.confirmed)row.generatedAcquisitionReceipt={...acquired,status:'confirmed',scope:'observed spell-countdown source window and native merge'};
 }
 if(initialSelection){row.actualGainConfirmed=false;row.observedCount=0;}
 return row;
}

function awaitCopyMerge(state,context,row,cards){
 const capture=context.giftAcquisition??context.rendleTransfer??context.automaticMinion;
 if(!capture?.before||!(row.originalBoardCopy||row.factory||row.rendle||context.automaticMinion&&row.actualGainConfirmed)
  ||row.generatedAcquisitionReceipt)return null;
 const targets=context.automaticMinion?row.arrivals.filter(a=>a.cardId===context.automaticGrant.minionCardId):row.arrivals;
 if(targets.length!==1)return null;
 const arrival=targets[0],entity=state.entities.get(arrival.entityId),cardFor=id=>cards.getCard(id,false),
  before=capture.before.generatedAcquisition,
  owned=before.rows.filter(e=>['PLAY','HAND'].includes(e.tags.ZONE)),inventory={board:owned,hand:[],heroCardId:before.heroCardId};
 if(!entity||entity.tags.ZONE!=='HAND'||!_reqBrainCopyEligibility().copyAcquisition(entity,inventory,cardFor).completes
  &&!_reqBrainTripleReward().mixedElementalAcquisition(entity,inventory,cards))return null;
 return {context,row,arrival};
}

function nestedCopyCheckers(ledger,context){
 return ledger.identityFrames.filter(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'
  &&f.owner===context.owner&&f.completed&&f.parents.some(p=>p.frameId===context.frameId));
}

function verifyCopyMerge(state,context,incoming,cards,checkerEvidence,jointArrivals=[]){
 const {gameId,owner,sourceEntityId,sourceCardId,rendleTransfer}=context,
  capture=context.giftAcquisition??rendleTransfer??context.automaticMinion,p=capture.before,
  q=_reqBrainTripleReward().captureSelectedAcquisition(state,id=>cards.getCard(id,false)),
  {handRow}=_reqBrainActivationSpellPayout(),handBefore=p.hand.map(handRow).sort((a,b)=>a.id-b.id),handAfter=q.hand.map(handRow),
  attributedHandArrivals=handAfter.filter(r=>jointArrivals.some(a=>a.entityId===r.id&&a.cardId===r.cardId)),
  expected={gameId,sourceEntityId,sourceCardId,owner,requested:1,arrivals:1,handBefore,handMax:p.handMax,heroCardId:p.generatedAcquisition.heroCardId};
 return _reqBrainTripleReward().verifyGeneratedAcquisition(expected,p,q,
   {handCards:handBefore},{handCards:handAfter},
   {creatorIds:[sourceEntityId],observedSourceFrame:capture.frame,...checkerEvidence,...(rendleTransfer?{stockSources:rendleTransfer.stock}:{}),
    attributedHandArrivals,
    selectedArrivals:[{entityId:incoming.entityId,cardId:incoming.cardId,arrivalLine:incoming.line}],
    acceptCard:r=>r.id===incoming.entityId&&r.cardId===incoming.cardId});
}

function closeCopyMerge(state,window,checker,cards){
 const {context,row,arrival}=window,{gameId,turn,streamId,epoch,owner}=context;
 if(state.gameId!==gameId||state.turn!==turn||checker.streamId!==streamId||checker.epoch!==epoch
  ||checker.owner!==owner||!checker.completed||checker.line<=row.endLine)return null;
 const result=verifyCopyMerge(state,context,arrival,cards,{followingTripleChecker:checker},row.arrivals.filter(a=>a.entityId!==arrival.entityId));
 if(!result.confirmed)return null;
 const observed={...row,endLine:checker.completedAtSource.line};
 if(row.rendle||context.automaticMinion)return withPassiveMerge(observed,result,'same actual hand arrival and following native triple');
 return settleOriginalCopy({...row,endLine:checker.completedAtSource.line,
  generatedAcquisitionReceipt:{...result,status:'confirmed',checkerFrameId:checker.frameId,checkerEntityId:checker.entityId,
   scope:'actual trinket copy HAND arrival joined to its following native triple checker'}},result);
}

function withPassiveMerge(row,merge,scope){
 const arrivals=row.arrivals.map(a=>{
  const merged=merge.merges.find(m=>m.consumedIds.includes(a.entityId));
  return merged?{...a,mergedIntoEntityId:merged.goldenId}:a;
 });
 return {...row,arrivals,generatedAcquisitionReceipt:{...merge,status:'confirmed',scope}};
}

function settleOriginalCopy(row,merge){
 const key=row.acquisitionOnly?'acquisitionReceipt':'periodicReceipt',received=row[key],
  arrivals=row.arrivals.map(a=>{
   const result=merge?.merges.find(m=>m.consumedIds.includes(a.entityId));
   return result?{...a,mergedIntoEntityId:result.goldenId}:a;
  }),settled=arrivals.length===row.requestedCount;
 return {...row,arrivals,observedCount:arrivals.length,actualGainConfirmed:settled,
  [key]:{...received,status:settled?'confirmed':'unobserved',actualGainConfirmed:settled,observedCount:arrivals.length,
   entityIds:merge?.goldenIds??arrivals.map(a=>a.entityId),resultCardIds:merge?.merges.map(m=>m.goldenCardId)??arrivals.map(a=>a.cardId),
   ...(merge?{goldenEntityIds:merge.goldenIds,consumedIds:merge.consumedIds}:{})}};
}

// A card entering HAND and a later confirmed use have separate receipts.
function observedHandUse(gameRows,turn,card){
 const matches=r=>r.entityId===card.entityId&&r.cardId===card.cardId;
 const legal=gameRows.find(r=>r.type==='decisionTrace'&&r.turn>=turn
  &&r.decisionState?.hand?.some(matches)&&r.decisionState.legal?.some(a=>a.kind==='play'&&matches(a)));
 const attempts=gameRows.filter(r=>r.type==='action'&&r.kind==='play'&&r.turn>=turn&&matches(r));
 for(const a of attempts){
  const late=a.actionAttemptId&&gameRows.find(r=>r.type==='actionEffectObservation'&&r.actionAttemptId===a.actionAttemptId
   &&r.turn===a.turn&&r.action?.kind==='play'&&matches(r.action)&&r.receiptLevel==='sendOption'&&r.effectStatus==='confirmed');
  if(!(a.effectStatus==='confirmed'&&a.result==='ok'&&a.receiptLevel==='sendOption')&&!late)continue;
  const input=a.actionAttemptId&&gameRows.find(r=>r.type==='inputAttribution'&&r.actionAttemptId===a.actionAttemptId&&r.turn===a.turn);
  return {firstLegalRevision:legal?.decisionState.revision??null,use:'confirmed',useAttemptId:a.actionAttemptId??null,
   actorConfidence:input?.actorConfidence??a.actorConfidence??'unknown',targetId:a.target??null,modeledStatPayoff:(late?null:a.observedPayoff?.modeledStatPayoff)??null};
 }
 return {firstLegalRevision:legal?.decisionState.revision??null,use:attempts.length?'attempted':'unobserved'};
}
function review(rows,type='trinketHandArrival',schema='trinket-hand-arrival/v1'){
 const observations=[],seen=new Map();
 for(const e of rows.filter(r=>r.type===type&&r.schema===schema)){
  const key=[e.gameId,e.streamId,e.epoch,e.frameId].join('/'),previous=seen.get(key);
  if(!previous||(e.endLine??0)>(previous.endLine??0)
   ||e.combatSpell&&e.endLine===previous.endLine&&e.recruitObservation)seen.set(key,e);
 }
 for(const e of seen.values()){
  const sameGame=rows.filter(r=>r.gameId===e.gameId);
  observations.push({...e,arrivals:e.arrivals.map(card=>{
   const merge=e.generatedAcquisitionReceipt?.status==='confirmed'
    ?e.generatedAcquisitionReceipt.merges?.find(m=>m.consumedIds.includes(card.entityId)
     &&Number.isSafeInteger(m.goldenId)&&typeof m.goldenCardId==='string'&&m.goldenCardId.length>0):null;
   const inputUse=observedHandUse(sameGame,e.turn,card),clientUse=e.recruitObservation?.uses?.find(u=>u.entityId===card.entityId&&u.cardId===card.cardId);
   return {...card,...inputUse,...(clientUse?{clientUse,...(inputUse.use!=='confirmed'?{
    use:'confirmed',useEvidence:'client-play-from-hand',targetId:clientUse.targetId,actorConfidence:clientUse.actorConfidence,
   }:{})}:{}),...(merge?{
    resultingEntityId:merge.goldenId,resultingCardId:merge.goldenCardId,
    resultUse:observedHandUse(sameGame,e.turn,{entityId:merge.goldenId,cardId:merge.goldenCardId})}:{})};
  })});
 }
 return observations;
}

function isFixedTavernSpell(entity,rule){
 return entity.cardId===rule.cardId&&['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags.CARDTYPE)
  &&[9,'TAVERN'].includes(entity.tags.SPELL_SCHOOL);
}
function pendingProtected(state,cards){
 const me=state.humanPlayer?.(),result=[],
  read=_reqDataCurrentScriptSlots().read,cardFor=id=>cards?.getCard?.(id,false);
 for(const e of state.entities.values()){
  const t=e.tags;if(!eligible(e)||t.CONTROLLER!==me?.playerId||t.ZONE!=='SETASIDE'||t.BACON_AWAITING_HAND_PROTECTED_SPAWN!==1)continue;
  const source=state.entities.get(t.CREATOR),rule=source&&(source.tags.CARDTYPE==='MINION'
   ?require('../data/current-spellcraft').nativeHandRule(source.cardId,cardFor):startHandRule(source.cardId,cardFor));
  if(!rule||source.tags.CONTROLLER!==me.playerId||t.CREATOR_DBID!==rule.dbfId)continue;
  const ownedFrame=f=>(f.type==='TRIGGER'||rule.sourceType==='MINION'&&rule.spellcraft&&f.type==='PLAY')
   &&f.entityId===source.id&&f.cardId===source.cardId&&f.owner===me.playerId,
   start=e.zoneTransitions?.find(z=>z.cardId===e.cardId&&z.to==='SETASIDE'&&z.initial&&z.channel==='PowerTaskList'
    &&z.causes?.some(ownedFrame)),
   frame=start?.causes?.findLast(ownedFrame);
  if(!frame)continue;
  let binding;
  if(rule.spellcraft){
   if(e.cardId!==rule.spellcraft.cardId||t.CARDTYPE!=='SPELL'||![10,'SPELLCRAFT'].includes(t.SPELL_SCHOOL))continue;
   binding={resourceFamily:'spellcraft'};
  }else if(rule.compass){
   const selectedRace=compassRace(source,cardFor),rewardRaces=compassRewardRaces(e,cardFor,selectedRace);
   if(!rewardRaces)continue;
   binding={selectedRace,rewardRaces};
  }else if(rule.fixedTavernSpell){
   if(!isFixedTavernSpell(e,rule.fixedTavernSpell))continue;
   binding={resourceFamily:'tavern-spell'};
  }else if(rule.automaticGrant){
   if(rule.automaticGrant.startIndex===null&&frame.triggerKeyword!=='TAG_NOT_SET')continue;
   const minionCardId=automaticMinionId(rule.automaticGrant,frame.triggerKeyword==='TAG_NOT_SET');
   if(!automaticGrantCard(e,{...rule.automaticGrant,minionCardId},cardFor))continue;
   binding={automaticGrant:true};
  }else if(rule.originalBoardCopy){
   if(t.CARDTYPE!=='MINION'||!originalCopyDefinition(e.cardId,cardFor))continue;
   binding={originalBoardCopy:true};
  }else if(rule.factory){
   const selected=read(source,1).value,card=cardFor(e.cardId);
   if(source.tags.BACON_TRINKET!==1||!_reqDataCurrentVisibleState().visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
    ||t.CARDTYPE!=='MINION'||card?.dbfId!==selected||!openingDiscovery.factoryProduct(source.cardId,card))continue;
   binding={selectedDbfId:selected};
  }else continue;
  result.push({schema:'protected-hand-spawn/v1',gameId:state.gameId,owner:me.playerId,sourceEntityId:source.id,sourceCardId:source.cardId,
   ...binding,entityId:e.id,cardId:e.cardId,line:start.line,frameId:frame.frameId,
   tags:structuredClone(t),tagSnapshot:structuredClone(e.tagSnapshot),tagSources:structuredClone(e.tagSources),status:'observed-protected-wait',playable:false});
 }
 return result.sort((a,b)=>a.line-b.line);
}
function resolveProtected(state,receipt,completed){
 if(state.gameId!==receipt.gameId||!completed||!receipt.pending?.length)return null;
 const combat=receipt.combatSpell&&state.parser.lifeResourceLedger();
 const ownedRelease=receipt.factory||receipt.chestPortrait
  ||receipt.automaticGrant?.startIndex===null&&receipt.automaticGrant.minionCardId;
 if(receipt.automaticGrant||receipt.factory||receipt.chestPortrait){
  const ledger=state.parser.lifeResourceLedger();
  if(ledger.lost||ledger.streamId!==receipt.streamId||ledger.epoch!==receipt.epoch)return null;
 }
 if(combat&&(combat.lost||combat.streamId!==receipt.streamId||combat.epoch!==receipt.epoch
  ||state.turn>receipt.turn+1))return null;
 const pending=[],arrivals=[...receipt.arrivals];
 for(const queued of receipt.pending){
  const e=state.entities.get(queued.entityId),move=e?.cardId===queued.cardId&&e.tags.CONTROLLER===receipt.owner
   &&(!combat&&!receipt.originalBoardCopy&&!receipt.fixedTavernSpell&&!receipt.automaticGrant&&!receipt.factory&&!receipt.chestPortrait
    ||e.tags.CREATOR===receipt.sourceEntityId&&e.tags.CREATOR_DBID===receipt.dbfId)
   &&(!receipt.chestPortrait||e.tags.CARDTYPE==='SPELL'&&e.tags.CANT_DISCARD===1&&e.tags.LITERALLY_UNPLAYABLE===1
    &&_reqDataCurrentScriptSlots().read(e,1).value===5)
   &&e.zoneTransitions?.find(z=>z.cardId===queued.cardId&&z.to==='HAND'&&z.channel==='PowerTaskList'&&z.line>receipt.endLine&&z.line<=completed.line
    &&(!ownedRelease||z.from==='SETASIDE'&&z.causes?.some(f=>f.cardId==='TB_BaconShop_8P_PlayerE'&&f.owner===receipt.owner&&f.type==='TRIGGER')));
  if(!move){pending.push(queued);continue;}
  const frame=move.causes?.at(-1),protectedAcquisition=!combat&&frame&&{
   schema:'protected-hand-acquisition/v1',gameId:receipt.gameId,owner:receipt.owner,entityId:e.id,cardId:e.cardId,
   sourceEntityId:queued.sourceEntityId,sourceCardId:queued.sourceCardId,generatedFrameId:queued.frameId,generatedLine:queued.line,
   arrivalFrameId:frame.frameId,arrivalLine:move.line,arrivalSourceEntityId:frame.entityId,arrivalSourceCardId:frame.cardId,
   arrivalFrameType:frame.type,arrivalFrameLine:frame.line,streamId:receipt.streamId,epoch:receipt.epoch};
  arrivals.push({entityId:e.id,cardId:e.cardId,line:move.line,frameId:frame?.frameId??null,arrivalTurn:state.turn,
   generatedLine:queued.line,generatedFrameId:queued.frameId,postArrivalZone:e.tags.ZONE,
   ...(receipt.originalBoardCopy?{originalCopyForm:queued.originalCopyForm,printedStats:queued.printedStats}:{}),
   ...(combat?{resourceFamily:queued.resourceFamily}:{}),
   ...(!combat||queued.status==='observed-protected-wait'?{protectedRelease:true}:{deferredArrival:true}),
   ...(protectedAcquisition?{protectedAcquisition}:{}),
   ...(e.tags.COPIED_FROM_ENTITY_ID?{copiedFromEntityId:e.tags.COPIED_FROM_ENTITY_ID}:{})});
 }
 if(arrivals.length===receipt.arrivals.length||receipt.automaticGrant&&!automaticGrantMatches(receipt.automaticGrant,[...arrivals,...pending]))return null;
 const row={...receipt,arrivals,pending,endLine:completed.line,status:'observed-arrival',
   ...(receipt.compass||receipt.spellcraft||receipt.fixedTavernSpell||receipt.automaticGrant||receipt.factory?{observedCount:arrivals.length,actualGainConfirmed:true,fullPayoutConfirmed:arrivals.length===receipt.requestedCount}:{}),
   ...(combat?combatSpellPayout(receipt,arrivals):{}),
  supersedes:receipt.status,arrivalTurn:state.turn,scope:'same observed protected entity entered HAND; no projected card, triple or stat gain'};
 if(receipt.chestPortrait)Object.assign(row,{observedCount:arrivals.length,actualGainConfirmed:true,
  chestPortrait:{...receipt.chestPortrait,operation:'create',chestEntityId:arrivals[0].entityId,remainingAfter:5,effectConfirmed:true}});
 return receipt.originalBoardCopy||receipt.factory&&!receipt.factoryInitial?settleOriginalCopy(row):row;
}

// The player's release trigger has its own inventory after the actor's effect.
// Look for real HAND departures in the shared action without pairing a slot
// with a particular reward.
function protectedHandDepartures(state,owner,startLine,hand){
 const ledger=state.parser.lifeResourceLedger(),
  action=ledger.frames.findLast(f=>['PLAY','POWER'].includes(f.type)&&f.owner===owner&&f.channel==='PowerTaskList');
 if(!action)return [];
 const retained=new Set(hand.map(e=>e.id)),departures=[];
 for(const e of state.entities.values()){
  if(e.tags.CONTROLLER!==owner||retained.has(e.id))continue;
  const move=e.zoneTransitions?.findLast(z=>!z.initial&&z.from==='HAND'&&z.to!=='HAND'
   &&z.channel==='PowerTaskList'&&z.line>action.line&&z.line<startLine
   &&z.causes?.some(f=>f.frameId===action.frameId));
  if(!move)continue;
  const effect=move.causes.findLast(f=>f.type==='POWER'&&f.entityId===action.entityId&&f.owner===owner),
   completed=effect&&[...ledger.identityFrames,...ledger.automaticActivations].find(f=>f.frameId===effect.frameId
    &&f.completed&&f.completedAtSource.channel==='PowerTaskList'&&f.completedAtSource.line<startLine);
  departures.push({entityId:e.id,cardId:move.cardId,to:move.to,line:move.line,actionFrameId:action.frameId,
   actionEntityId:action.entityId,actionCardId:action.cardId,
   ...(completed?{effectFrameId:completed.frameId,effectClosedAtLine:completed.completedAtSource.line}:{})});
 }
 return departures.sort((a,b)=>a.line-b.line);
}

function openProtectedAcquisition(state,block,cards,receipts){
 if(!receipts.size||block.type!=='TRIGGER'||block.observation?.channel!=='PowerTaskList')return null;
 const source=state.entities.get(block.entityId),owner=state.humanPlayer()?.playerId;
 if(source?.cardId!=='TB_BaconShop_8P_PlayerE'||source.tags.CONTROLLER!==owner)return null;
 const inventory=_reqBrainActivationSpellPayout(),triple=_reqBrainTripleReward(),
  before={...inventory.captureArrivalInventory(state),generatedAcquisition:triple.captureGeneratedAcquisition(state,id=>cards?.getCard?.(id,false))},
  startLine=block.observation.line,departures=protectedHandDepartures(state,owner,startLine,before.hand);
 return {gameId:state.gameId,frameId:block.frameId,streamId:block.streamId,epoch:block.epoch,startLine,departures,before,receipts:new Map()};
}
function closeProtectedAcquisition(state,window,block,cards){
 if(!window||state.gameId!==window.gameId||!block.completed||block.frameId!==window.frameId
  ||block.streamId!==window.streamId||block.epoch!==window.epoch)return [];
 const inventory=_reqBrainActivationSpellPayout(),triple=_reqBrainTripleReward(),p=window.before,
  q={...inventory.captureArrivalInventory(state),generatedAcquisition:triple.captureGeneratedAcquisition(state,id=>cards?.getCard?.(id,false))},
  before={handCards:p.hand.map(inventory.handRow)},after={handCards:q.hand.map(inventory.handRow)},rows=[],
  endLine=block.completedAtSource.line;
 for(const receipt of window.receipts.values()){
  const bridges=receipt.arrivals.flatMap(r=>r.protectedAcquisition?.arrivalFrameId===window.frameId?[r.protectedAcquisition]:[]);
  if(!bridges.length)continue;
  const release={frameId:window.frameId,startLine:window.startLine,endLine,handMax:p.handMax,
   beforeHandCount:p.hand.length,afterHandCount:q.hand.length,departures:window.departures,
   arrivals:bridges.map(({entityId,cardId,arrivalLine})=>({entityId,cardId,line:arrivalLine})).sort((a,b)=>a.line-b.line)};
  const row={...receipt,endLine,protectedReleaseWindows:[...(receipt.protectedReleaseWindows??[]),release]};
  rows.push(row);
  if(receipt.spellcraft||receipt.combatSpell)continue;
  const minionCardId=receipt.automaticGrant?.minionCardId,
   mergeBridges=minionCardId?bridges.filter(b=>b.cardId===minionCardId):bridges;
  if(!mergeBridges.length)continue;
  // This count is the actual release batch, not the original queued promise.
  const expected={owner:receipt.owner,sourceEntityId:receipt.sourceEntityId,sourceCardId:receipt.sourceCardId,
   heroCardId:p.generatedAcquisition.heroCardId,requested:mergeBridges.length,arrivals:mergeBridges.length,
   handMax:p.handMax,handBefore:[...before.handCards].sort((a,b)=>a.id-b.id)};
  const attributedHandArrivals=minionCardId?after.handCards.filter(r=>bridges.some(b=>b.entityId===r.id&&b.cardId===r.cardId&&b.cardId!==minionCardId)):[],
   result=triple.verifyGeneratedAcquisition(expected,p,q,before,after,{creatorIds:[receipt.sourceEntityId],protectedArrivals:mergeBridges,
    attributedHandArrivals,acceptCard:r=>mergeBridges.some(b=>b.entityId===r.id&&b.cardId===r.cardId)});
  if(result.confirmed){
   row.generatedAcquisitionReceipt={...result,status:'confirmed',scope:'observed protected HAND release and native merge; no projected reward or stats'};
   row.scope='original creation linked to distinct observed HAND release and confirmed native merge';
   if(receipt.originalBoardCopy||receipt.factory&&!receipt.factoryInitial)Object.assign(row,settleOriginalCopy(row,result));
   if(minionCardId)Object.assign(row,withPassiveMerge(row,result,row.generatedAcquisitionReceipt.scope));
  }
 }
 return rows;
}

module.exports={open,receipt,review,observedHandUse,closedHandPlay,closedCombatSpellUse,combatSpellAvailableOnRecruit,heldCombatSpell,originalBoardCopyTargets,
 pendingProtected,resolveProtected,openProtectedAcquisition,closeProtectedAcquisition,
 awaitCopyMerge,closeCopyMerge};
