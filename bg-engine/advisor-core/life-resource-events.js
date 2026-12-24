'use strict';
const _reqBrainSeason15TimewarpTribalPlay = () => require('./brain/season15/timewarp-tribal-play');
const _reqDataActivatedEffects = () => require('./data/activated-effects');
const {scheduledReturnMarkers}=require('./brain/season15/held-tavern-spells');
const {randomUUID}=require('crypto');
const {IDS:RECRUIT_DEATH_GROWTH_IDS}=require('./brain/recruit-death-growth');
const {COMPETITIVE_SPIRIT,ATTACK_MINION_SECRETS,MINION_RESULT_SECRETS}=require('./brain/secret-power');
const {IDS:HOOKFANG_IDS}=require('./brain/hookfang-discovery');
const openingDiscovery=require('./brain/opening-trinket-discovery');
const {IDS:FELBOAR_IDS}=require('./brain/felboar-spell-counter');
const {recordMealAttachment,recordSpellAttachment,startGroup,recordGroup,closeClaw}=require('./brain/consume-attachment');
const turnStartShopDiscount=require('./brain/season15/turn-start-shop-discount');
const temporarySpendKeywords=require('./brain/season15/temporary-spend-keywords');
const ordinarySpendEffects=require('./brain/season15/ordinary-spend-effects');
const sourceCounters=require('@firestone-hs/reference-data').GameTag,
 GEM_QUALITY_TAGS=new Map(['BACON_BLOODGEMBUFFATKVALUE','BACON_BLOODGEMBUFFHEALTHVALUE']
  .flatMap((tag,i)=>[[tag,i===0?'attack':'health'],[String(sourceCounters[tag]),i===0?'attack':'health']])),
 DEITY_STAT_TAGS=new Map(['BACON_OLD_GOD_ATTACK','BACON_OLD_GOD_HEALTH']
  .flatMap((tag,i)=>[[tag,i===0?'attack':'health'],[String(sourceCounters[tag]),i===0?'attack':'health']])),
 SPELL_QUALITY_TAGS=new Map(['ATTACK','HEALTH'].flatMap((axis,i)=>{
  const name='TAVERN_SPELL_'+axis+'_INCREASE',key=i?'TavernSpellHealthBuff':'TavernSpellAttackBuff';
  return [[name,key],[String(sourceCounters[name]),key]];
 })),
 HAND_GROWTH_IDS=new Set(['BG31_332','BG31_332_G']),GEM_DEATH_IDS=new Set(['BG35_437','BG35_437_G','BG23_017','BG23_017_G']),
 DEITY_HAND_IDS=new Set(['BG36_109','BG36_109_G']),HISTORY_SELF_IDS=new Set(['BG35_342','BG35_342_G']),
 BATTLECRY_HISTORY_SELF_IDS=new Set(['BG36_360t6','BG36_360_Gt6']);
const ACTIONS=new Set(['TB_BaconShop_DragBuy','TB_BaconShop_DragBuy_Spell','TB_BaconShop_8p_Reroll_Button','TB_BaconShop_HP_049']),
 COUNTERS=new Set(['BG26_524','BG26_524_G']),
 SURGING_SCALES=new Set(['BG29_870t','BG29_870_Gt']),SCARS_MARKS=new Set(['BG36_MidGameEffect_000t28te','BG36_MidGameEffect_000t28e']),
 GEM_SUPPLY=new Set(['BG20_100','BG20_105','BG33_888'].flatMap(id=>[id,id+'_G'])),
 GEM_COPY=new Set(['BG20_HERO_103_Buddy','BG20_HERO_103_Buddy_G']),
 GEM_HERO_POWER='BG20_HERO_103p',
 ARRIVAL_HERO_POWERS=new Set([GEM_HERO_POWER,'TB_BaconShop_HP_085','BG28_HERO_801p','TB_BaconShop_HP_072','BG36_HERO_002p']),
 MINION_ARRIVAL_POWERS=new Set(['TB_BaconShop_HP_072','BG36_HERO_002p']),
 MINION_ARRIVAL_STATS=new Set(['BG25_922','BG25_922_G','BG32_234','BG32_234_G','BG35_MagicItem_713']),
 BATTLECRY_REPLAY=new Set(['BG36_701','BG36_701_G','TB_BaconShop_HP_022']),
 RALLY_REPLAY=new Set(['BG36_243','BG36_243_G']),
 MACAW_SHOP_SOURCES=new Set(['BG27_016','BG27_016_G','BG36_362','BG36_362_G']),
 COUPLED_MINION_SELLERS=new Set(['BG36_308','BG36_308_G']),
 AUTOMATIC_CASTS=new Set(['BG36_508','BG36_508_G']),
 GOLD_TAGS=new Set(['RESOURCES','TEMP_RESOURCES','RESOURCES_USED','MAXRESOURCES','BACON_MAX_RESOURCES','3148',
  'BACON_PLAYER_EXTRA_GOLD_NEXT_TURN','BACON_PLAYER_OVERDRAWN_GOLD_NEXT_TURN']);
function ordinarySpendInput(frame, entity, game, clientBuild, gameType) {
 if((clientBuild!==260747&&clientBuild!==258741)||gameType!=='GT_BATTLEGROUNDS'||frame.type!=='PLAY'||frame.channel!=='PowerTaskList'
  ||game?.tags.BACON_IN_COMBAT_PHASE===1||!Number.isSafeInteger(game?.tags.TURN)||game.tags.TURN%2!==1)return null;
 const {cardId}=frame,t=entity?.tags;
 if(cardId==='TB_BaconShop_DragBuy'||cardId==='TB_BaconShop_DragBuy_Spell')return 'buy';
 if(/^TB_BaconShop_[18]p_Reroll_Button$/.test(cardId||''))return 'refresh';
 if(/^TB_BaconShopTechUp0[2-7]_Button$/.test(cardId||''))return 'techUp';
 if(t?.CARDTYPE==='HERO_POWER'&&t.ZONE==='PLAY')return 'heroPower';
 if(t?.CARDTYPE==='MINION'&&t.ZONE==='PLAY'&&t.INTERACTABLE_OBJECT===1
  &&_reqDataActivatedEffects().activationProfile(cardId)?.executionReady)return 'activate';
 if(t?.ZONE==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)&&t.COST>0)return 'play';
 return null;
}
const rallyReplayRoot=f=>f.type==='POWER'&&RALLY_REPLAY.has(f.cardId)&&f.channel==='PowerTaskList';
const combatIncomeTrigger=f=>f.type==='TRIGGER'&&f.cardId==='BG28_884e'&&f.channel==='PowerTaskList';
class LifeResourceEvents{
 constructor(){this.schema='life-resource-events/v1';this.streamId=randomUUID();this.epoch=0;this.reset();}
 static restore(value){
  if(value instanceof LifeResourceEvents)return value;
  if(value==null)return new LifeResourceEvents();
  const integer=n=>Number.isSafeInteger(n)&&n>=0;
  const validTask=(t,id)=>!!t&&integer(id)&&id>0&&t.id===id&&[t.parentId,t.previousId].every(n=>n===null||integer(n)&&n<id)
   &&(t.line===null||integer(t.line))&&(!Object.hasOwn(t,'conflict')||typeof t.conflict==='boolean');
  const validTaskState=value.taskContexts instanceof Map&&value.taskContexts.size<=1024
   &&[...value.taskContexts].every(([id,t])=>validTask(t,id))
   &&(value.taskContext===null||validTask(value.taskContext,value.taskContext?.id)&&['id','parentId','previousId','line','conflict'].every(k=>value.taskContexts.get(value.taskContext.id)?.[k]===value.taskContext[k]))
   &&(value.hasTaskMetadata===true||value.taskContext===null&&value.taskContexts.size===0);
  if(value.schema==='life-resource-events/v1'&&typeof value.streamId==='string'&&/^[a-f0-9-]{36}$/.test(value.streamId)
    &&['epoch','sequence','actionSequence','frameSequence'].every(k=>integer(value[k]))
    &&Array.isArray(value.frames)&&value.frames.length<=128&&Array.isArray(value.events)&&value.events.length<=256
    &&Array.isArray(value.actions)&&value.actions.length<=64&&(value.lost===null||typeof value.lost==='string')
    &&typeof value.hasTaskMetadata==='boolean'&&validTaskState
    &&(value.automaticActivations==null||Array.isArray(value.automaticActivations)&&value.automaticActivations.length<=8
      &&value.automaticActivations.every(r=>r&&integer(r.frameId)&&typeof r.cardId==='string'
        &&Array.isArray(r.automaticSpells)&&r.automaticSpells.length<=64
        &&r.automaticSpells.every(s=>s&&integer(s.frameId)&&typeof s.cardId==='string')))){
   try{
    const restored=Object.create(LifeResourceEvents.prototype);
    for(const k of ['schema','streamId','epoch','sequence','actionSequence','frameSequence','frames','events','actions','lost','hasTaskMetadata','taskContext','taskContexts'])restored[k]=structuredClone(value[k]);
    restored.automaticActivations=structuredClone(value.automaticActivations??[]);
    restored.scheduledGrowthActivations=structuredClone(value.scheduledGrowthActivations??[]);
    restored.identityFrames=structuredClone(value.identityFrames??[]);
    return restored;
   }catch{ /* Unknown snapshot contents cannot restore the previous stream. */ }
  }
  const fresh=new LifeResourceEvents();fresh.lost='life-resource-restore-unverified';return fresh;
 }
 reset(){this.epoch++;this.sequence=0;this.actionSequence=0;this.frameSequence=0;this.frames=[];this.events=[];this.actions=[];this.automaticActivations=[];this.scheduledGrowthActivations=[];this.identityFrames=[];this.lost=null;this.hasTaskMetadata=false;this.taskContext=null;this.taskContexts=new Map();}
 watermark(){return {schema:'life-resource-watermark/v1',streamId:this.streamId,epoch:this.epoch,sequence:this.sequence,actionSequence:this.actionSequence};}
 retireFrames(reason){
  for(const frame of this.frames)if(frame.actionId)this.actions.push({...frame,endedAtSequence:this.sequence,completed:false,unknownReason:reason});
  if(this.actions.length>64)this.actions.splice(0,this.actions.length-64);this.frames=[];
 }
 task({id,parentId=null,previousId=null,line=null}){
  if(!Number.isSafeInteger(id)||id<=0){this.hasTaskMetadata=true;this.taskContext=null;return;}
  // A fresh independent task root is not a continuation of an unclosed PLAY.
  // Parent/Previous continuations may legitimately span many task fragments.
  if(parentId===0&&previousId===0&&id!==this.taskContext?.id)this.retireFrames('independent-applied-task-root');
  const invalid=[parentId,previousId].some(n=>n!==null&&(!Number.isSafeInteger(n)||n<0||n>=id)),
   old=this.taskContexts.get(id),conflict=invalid||!!old&&(old.conflict||old.parentId!==parentId||old.previousId!==previousId);
  this.hasTaskMetadata=true;this.taskContext={id,parentId,previousId,line,...(conflict?{conflict:true}:{})};this.taskContexts.set(id,this.taskContext);
  if(this.taskContexts.size>1024)this.taskContexts.delete(this.taskContexts.keys().next().value);
 }
 taskBelongsTo(rootId,taskId=this.taskContext?.id){
  if(!Number.isSafeInteger(rootId)||rootId<=0||!Number.isSafeInteger(taskId)||taskId<=0)return false;
  const visit=[taskId],seen=new Set();
  while(visit.length){const id=visit.pop();if(seen.has(id))continue;seen.add(id);const task=this.taskContexts.get(id);
   if(!task||task.conflict)continue;if(id===rootId)return true;
   for(const parent of [task.parentId,task.previousId])if(Number.isSafeInteger(parent)&&parent>0&&parent<id)visit.push(parent);
  }
  return false;
 }
 taskEnd(){this.hasTaskMetadata=true;this.taskContext=null;}
 magneticCoinAnimation(entityId,entities,source,game){
  const frame=this.frames.at(-1);
  if(frame?.type!=='TRIGGER'||frame.triggerKeyword!=='TRIGGER_VISUAL'||frame.effectIndex!==1||frame.entityId!==entityId
   ||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(game?.tags?.STEP)
   ||this.hasTaskMetadata&&!this.taskBelongsTo(frame.taskListId))return;
  const inherited=require('./brain/inherited-magnetic-end-turn'),entity=entities.get(entityId);
  if(entity?.cardId!==frame.cardId||require('./data/card-catalog.json').records[frame.effectCardId])return;
  const layers=inherited.observedStartIncomeCarrier(entity,entities,frame.owner);
  if(layers)frame.magneticIncome={layers,animationLine:source.line};
 }
 start({type,entity,targetId,triggerKeyword=null,effectCardId=null,effectIndex=null,subOption=null,source,entities,game,clientBuild,gameType}){
  if(type==='PLAY')this.retireFrames('new-play-before-resource-frame-closed');
  const frame={frameId:++this.frameSequence,type,entityId:entity?.id??null,cardId:entity?.cardId??null,owner:entity?.tags?.CONTROLLER??null,targetId,
   channel:source?.channel??null,line:source?.line??null,taskListId:this.taskContext?.id??null,triggerKeyword,effectCardId,effectIndex,
   ...(subOption!=null?{subOption}:{})};
  if(type==='TRIGGER'&&triggerKeyword==='TRIGGER_VISUAL')
   require('./brain/season15/travel-winner-receipt').start(frame,entity,game,clientBuild,gameType);
  if(/^BG34_950(?:_G)?$/.test(frame.cardId||''))require('./brain/season15/slab-purchase').recordActivation(frame,entity,game);
  if(combatIncomeTrigger(frame)){frame.gameTurn=game?.tags?.TURN;frame.gameStep=game?.tags?.STEP;}
  if(frame.cardId==='BG37_031'||frame.cardId==='BG37_031_G'){
   const observed=turnStartShopDiscount.sourceFrame(frame,entity,game);
   if(observed)frame.turnStartShopDiscount=observed;
  }
  if(type==='TRIGGER'&&frame.cardId==='BG36_883e'&&frame.channel==='PowerTaskList')
   require('./brain/winners-bread').start(frame,entity,entities.get(entity.tags.ATTACHED),game);
  if(frame.channel==='PowerTaskList'){
   if((clientBuild===260747||clientBuild===258741)&&gameType==='GT_BATTLEGROUNDS')
    require('./brain/season15/timewarp-reflection').observeFrame(frame,entity,entities);
   const endTurnReplay=require('./brain/season15/efficient-engineer');
   if(endTurnReplay.sourceId(frame.cardId)||this.frames.some(parent=>parent.targetEndTurns))
    endTurnReplay.recordStart(frame,this.frames);
   if(type==='TRIGGER'&&require('./brain/season15/painter-growth').isCarrier(frame.cardId)){
    const play=this.frames.findLast(parent=>parent.type==='PLAY'&&parent.owner===frame.owner);
    if(play){frame.painterTrigger=true;play.painterPlay=true;}
   }
   if(type==='TRIGGER'&&(_reqBrainSeason15TimewarpTribalPlay().ruleFor(frame.cardId)
    ||require('./brain/season15/timewarp-recruit-passives').NEXT_REFRESH_FEED_IDS.has(frame.cardId))){
    const play=this.frames.findLast(parent=>parent.type==='PLAY'&&parent.owner===frame.owner);
    if(play){frame.timewarpTribalTrigger=true;play.timewarpTribalPlay=true;}
   }
   startGroup(frame,this.frames,entity);
   if(type==='TRIGGER'&&['BG32_892','BG32_892_G'].includes(frame.cardId)&&entity.tags.ZONE==='PLAY'
    &&!entity.tags.DORMANT&&!entity.tags.SILENCED&&this.frames.some(parent=>parent.type==='PLAY'&&parent.owner===frame.owner))
    frame.dreamInquisitorDamage=true;
   if(type==='PLAY'&&entity?.tags.CARDTYPE==='MINION'&&entity.tags.ZONE==='HAND')frame.handMinionPlay=true;
   if(type==='TRIGGER'&&triggerKeyword==='TRIGGER_VISUAL'&&FELBOAR_IDS.has(frame.cardId)
    &&entity.tags.ZONE==='PLAY'&&entity.tags.TAG_SCRIPT_DATA_NUM_1===1){
    const parent=this.frames.find(f=>f.owner===frame.owner&&['PLAY','POWER'].includes(f.type));
    if(parent){
     parent.felboarMealRoot=true;
     frame.felboarMeal={threshold:entity.tags.TAG_SCRIPT_DATA_NUM_2,remaining:[],
      before:{attack:entity.tags.ATK,health:entity.tags.HEALTH},after:{},departures:[]};
    }
   }
   if(type==='TRIGGER'&&triggerKeyword==='TRIGGER_VISUAL'&&HOOKFANG_IDS.has(frame.cardId)&&entity.tags.ZONE==='PLAY'){
    const parent=this.frames.findLast(f=>['PLAY','POWER'].includes(f.type)&&f.owner===frame.owner);
    if(parent){
     frame.hookfangParentFrameId=parent.frameId;
     parent.hookfangGrowth??={triggers:[],changes:[]};
    }
   }
   if(type==='PLAY'&&frame.cardId==='TB_BaconShop_DragSell'){
    const targetCardId=entities?.get(targetId)?.cardId;
    if(require('./brain/season15/bounty-shop-sale').IDS.has(targetCardId))frame.bountyShopSale=targetId;
    if(COUPLED_MINION_SELLERS.has(targetCardId))frame.coupledMinionSale=true;
    if(require('./brain/gem-sale-resource').isKnownMinionSale(targetCardId)
     ||require('./brain/random-minion-sale').IDS.has(targetCardId))frame.knownMinionSale=true;
   }
   if(type==='PLAY'&&SURGING_SCALES.has(frame.cardId))frame.surgingScalesChanges=[];
   else if(['TRIGGER','POWER'].includes(type)){
    const cast=this.frames.find(f=>f.surgingScalesChanges);
    if(cast?.owner===frame.owner&&cast.targetId===frame.entityId)frame.surgingScalesPlayFrameId=cast.frameId;
   }
   if(type==='PLAY'&&frame.cardId==='BG28_604')frame.butcheringAuraChanges=[];
  }
  if((RECRUIT_DEATH_GROWTH_IDS.has(frame.cardId)||HISTORY_SELF_IDS.has(frame.cardId)||BATTLECRY_HISTORY_SELF_IDS.has(frame.cardId))&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList')
   frame.statChanges=[];
  if (['PLAY','POWER'].includes(type) && frame.channel==='PowerTaskList' && ['BG33_817','BG35_149','BG34_Treasure_917'].includes(frame.cardId))
   frame.heldSeasonSpellStats=[];
  if(type==='TRIGGER'&&frame.channel==='PowerTaskList'&&['BG31_360','BG31_360_G'].includes(frame.cardId))frame.statChanges=[];
  if(['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'&&entity?.tags.ZONE==='PLAY'
   &&require('./brain/played-resource-growth').nagaQualityIds.has(frame.cardId)
   &&this.frames.some(f=>f.type==='PLAY'&&f.owner===frame.owner))frame.nagaThresholdSource=true;
  if(frame.channel==='PowerTaskList'&&type==='TRIGGER'&&frame.triggerKeyword==='DEATHRATTLE'&&MACAW_SHOP_SOURCES.has(frame.cardId)
   &&this.frames.some(f=>rallyReplayRoot(f)&&f.owner===frame.owner)
   &&this.frames.some(f=>['BGS_078','TB_BaconUps_135'].includes(f.cardId)&&['RALLY','BACON_RALLY'].includes(f.triggerKeyword)))
   frame.shopStatChanges=[];
  if(HAND_GROWTH_IDS.has(frame.cardId)&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'){
   frame.statChanges=[];frame.counterChanges=[];
  }
  if(MINION_ARRIVAL_STATS.has(frame.cardId)&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'
   &&entity.tags.ZONE==='PLAY'&&!entity.tags.SILENCED&&!entity.tags.DORMANT
   &&this.frames.some(f=>f.type==='POWER'&&MINION_ARRIVAL_POWERS.has(f.cardId)&&f.owner===frame.owner)){
   frame.minionArrivalStats=true;frame.statChanges=[];
  }
  if(/^BG34_Giant_320(?:_G)?$/.test(frame.cardId||'')&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'){
   const sale=this.frames.findLast(f=>f.type==='POWER'&&f.owner===frame.owner
    &&(f.cardId==='TB_BaconShop_DragSell'&&f.targetId!=null||entities.get(f.entityId)?.tags.CARDTYPE==='MINION'));
   if(sale){
    sale.murlocQualitySaleRoot=true;frame.murlocQualitySale={saleFrameId:sale.frameId};
    frame.globalChanges=[];frame.counterChanges=[];
   }
  }
  if((GEM_DEATH_IDS.has(frame.cardId)||triggerKeyword==='DEATHRATTLE')&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList')
   frame.globalChanges=[];
  if(type==='POWER'&&frame.channel==='PowerTaskList'&&/^BG32_237(?:_G)?$/.test(frame.cardId||'')
   &&this.frames.some(parent=>parent.type==='PLAY'&&parent.entityId===frame.entityId&&parent.owner===frame.owner))
   frame.globalChanges=[];
  if(DEITY_HAND_IDS.has(frame.cardId)&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'){
   frame.deityChanges=[];frame.statChanges=[];
  }
  if(triggerKeyword==='DEATHRATTLE'&&frame.channel==='PowerTaskList'
   &&this.frames.some(f=>f.cardId==='BG36_MagicItem_208t'&&f.type==='PLAY'&&f.owner===frame.owner))
   frame.deityChanges=[];
  if(frame.cardId==='BG30_MagicItem_402'&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'){
   frame.statChanges=[];
   for(const actor of this.frames)if(['POWER','PLAY','TRIGGER'].includes(actor.type))actor.discardGemActor=true;
  }
  const discardGemSource=this.frames.findLast(f=>f.cardId==='BG30_MagicItem_402'&&f.statChanges);
  if(discardGemSource&&(frame.cardId==='BG20_GEM'||frame.effectCardId==='BG20_GEM')&&frame.channel==='PowerTaskList')
   frame.discardGemSourceFrameId=discardGemSource.frameId;
  const installedStartSecret=frame.cardId===COMPETITIVE_SPIRIT
   &&(entity.tags.ZONE==='SECRET'&&entity.tags.SECRET===1||entity.zoneTransitions?.some(z=>
    z.to==='SECRET'&&z.cardId===COMPETITIVE_SPIRIT&&z.channel==='PowerTaskList'));
  if((frame.cardId==='BG31_881te2'||installedStartSecret)&&['TRIGGER','POWER'].includes(type)&&frame.channel==='PowerTaskList'){
   frame.scheduledStatChanges=[];frame.gameTurn=game?.tags?.TURN;frame.gameStep=game?.tags?.STEP;
   if(frame.cardId==='BG31_881te2')frame.scheduledStatAttachments=[];
   frame.startBoard=[...(entities?.values()||[])].filter(e=>e.tags.CONTROLLER===frame.owner
    &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(e=>({entityId:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH}));
  }
  if(frame.channel==='PowerTaskList'&&type==='TRIGGER'&&triggerKeyword==='SECRET'
   &&MINION_RESULT_SECRETS.has(frame.cardId)&&entity.tags.ZONE==='SECRET'){
   frame.secretTurn=game?.tags?.TURN;
   frame.secretMinions=[];
   if(ATTACK_MINION_SECRETS.has(frame.cardId)){
    const attacker=entities?.get(game?.tags?.PROPOSED_ATTACKER),defender=entities?.get(game?.tags?.PROPOSED_DEFENDER);
    if(attacker?.tags.ZONE==='PLAY'&&defender?.tags.ZONE==='PLAY'&&defender.tags.CONTROLLER===frame.owner
     &&attacker.tags.CONTROLLER!==frame.owner)frame.secretAttack={attackerEntityId:attacker.id,defenderEntityId:defender.id};
   }
  }
  const discoveryTiming=openingDiscovery.triggerTiming(frame,game);
  if(discoveryTiming){
   frame.openingDiscoveryTurn=game.tags.TURN;
   frame.openingDiscoveryTiming=discoveryTiming;
   if(frame.cardId===openingDiscovery.HEARTH){
    frame.hearthAmount=require('./data/current-script-slots').read(entity,1).value;
    frame.hearthAssignments=[];
   }
  }
  const castRoot=this.frames.findLast(f=>f.automaticSpells);
  if(!castRoot&&(AUTOMATIC_CASTS.has(frame.cardId)||ordinarySpendEffects.isGeneratedCastSource(frame.cardId)
    &&type==='TRIGGER')&&entity?.tags?.CARDTYPE==='MINION'&&entity.tags.ZONE==='PLAY'
    &&['POWER','TRIGGER'].includes(type)&&frame.channel==='PowerTaskList'){
   frame.automaticSpells=[];frame.castAmount=entity.tags.TAG_SCRIPT_DATA_NUM_2;
   const parent=this.frames.at(-1);
   if(parent?.type==='PLAY'&&parent.entityId===frame.entityId&&parent.cardId===frame.cardId
    &&parent.owner===frame.owner&&parent.channel===frame.channel)
    frame.paidPlay={frameId:parent.frameId,line:parent.line};
  }else if(castRoot&&['SPELL','BATTLEGROUND_SPELL'].includes(entity?.tags?.CARDTYPE)&&type==='POWER'){
   if(castRoot.automaticSpells.length<64)castRoot.automaticSpells.push({...frame,parentFrameId:this.frames.at(-1)?.frameId,
    cardType:entity.tags.CARDTYPE,closed:false,
    ...(frame.cardId==='BG34_444'&&ordinarySpendEffects.isGeneratedCastSource(castRoot.cardId)?{
     statPair:[1,2].map(slot=>require('./data/current-script-slots').read(entity,slot).value)}:{})});
   else castRoot.automaticSpellsTruncated=true;
  }
  const directStealPower=type==='POWER'&&frame.cardId==='TB_BaconShop_HP_049'
   &&!this.frames.some(f=>f.actionId!=null&&f.entityId===frame.entityId&&f.cardId===frame.cardId);
  const deferred=require('./brain/deferred-gold-primary'),scheduledRule=deferred.RULES[frame.cardId]??deferred.PARENTS[frame.cardId],
   directSchedule=frame.channel==='PowerTaskList'&&scheduledRule
    &&(type==='PLAY'&&scheduledRule.kind!=='activate'&&entity.tags.ZONE==='HAND'
     ||type==='POWER'&&scheduledRule.kind==='activate'&&entity.tags.ZONE==='PLAY'
      &&!this.frames.some(f=>f.actionId!=null&&f.entityId===frame.entityId&&f.cardId===frame.cardId));
  const ordinarySpendKind=ordinarySpendInput(frame,entity,game,clientBuild,gameType);
  if(ordinarySpendKind)frame.ordinarySpendKind=ordinarySpendKind;
  if(ordinarySpendKind||type==='PLAY'&&ACTIONS.has(frame.cardId)||directStealPower||directSchedule)
   Object.assign(frame,{actionId:++this.actionSequence,startedAtSequence:this.sequence});
  if(this.frames.length>=128){this.lost='life-resource-frame-depth-exceeded';return;}
  this.frames.push(frame);
  return frame;
 }
 end({source}={}){
  const frame=this.frames.pop();if(!frame)return;
  const taskBound=!this.hasTaskMetadata||this.taskBelongsTo(frame.taskListId),
   sourceBound=source?.channel===frame.channel&&Number.isSafeInteger(source?.line)&&source.line>=frame.line,
   completed=taskBound&&sourceBound;
  for(const root of this.frames)if(root.automaticSpells){const spell=root.automaticSpells.find(s=>s.frameId===frame.frameId);
   if(spell)Object.assign(spell,{closed:completed,endLine:source?.line??null});}
  if(frame.automaticSpells){
   this.automaticActivations.push({...frame,completed,completionLine:source?.line??null,
    ...(this.lost?{unknownReason:this.lost}:{})});
   if(this.automaticActivations.length>8)this.automaticActivations.shift();
  }
  const ended={...frame,endedAtSequence:this.sequence,completed,completionTaskBound:taskBound,
   completedAtSource:{channel:source?.channel??null,line:source?.line??null,taskListId:this.taskContext?.id??null},
   ...(!completed?{unknownReason:'resource-frame-close-context-unbound'}:{})};
  if(frame.engineerRoot!=null)require('./brain/season15/efficient-engineer').recordEnd(ended,this.frames);
  if(ended.consumeClaw)closeClaw(ended,this.frames);
  if(completed&&frame.protectedHandRelease){
   const actor=this.frames.findLast(f=>f.type==='PLAY'&&f.owner===frame.owner);
   if(actor)(actor.protectedReleaseFrames??=[]).push(frame.frameId);
  }
  if(completed&&frame.hookfangParentFrameId){
   const parent=this.frames.find(f=>f.frameId===frame.hookfangParentFrameId);
   parent.hookfangGrowth.triggers.push({entityId:frame.entityId,cardId:frame.cardId,line:frame.line});
  }
  // Preserve closure on the existing resource rows. Consumers can total the
  // whole leaf window, including resource reclassification, after it ends.
  for(const row of this.events)if(row.causes?.at(-1)?.frameId===frame.frameId)
   row.sourceWindow={frameId:frame.frameId,completed,endSequence:this.sequence,endLine:source?.line??null};
  if(frame.scheduledStatChanges||frame.winnersBread){
   this.scheduledGrowthActivations.push(ended);
   if(this.scheduledGrowthActivations.length>32)this.scheduledGrowthActivations.shift();
  }
   const baitRoot=f=>['BG36_201','BG36_201_G'].includes(f.cardId)&&['PLAY','POWER'].includes(f.type);
   const rallyReplayFrame=rallyReplayRoot(frame)||frame.type==='TRIGGER'&&['BACON_RALLY','RALLY'].includes(frame.triggerKeyword)
    &&this.frames.some(f=>rallyReplayRoot(f)&&f.targetId===frame.entityId&&f.owner===frame.owner);
   const gemArrivalFrame=GEM_SUPPLY.has(frame.cardId)&&['PLAY','TRIGGER','POWER'].includes(frame.type)
    ||GEM_COPY.has(frame.cardId)&&['TRIGGER','POWER'].includes(frame.type)
      &&this.frames.some(f=>GEM_SUPPLY.has(f.cardId)||f.cardId===GEM_HERO_POWER&&f.type==='POWER')
    ||(ARRIVAL_HERO_POWERS.has(frame.cardId)||BATTLECRY_REPLAY.has(frame.cardId))&&frame.type==='POWER';
   if(frame.channel==='PowerTaskList'&&(frame.protectedHandRelease||frame.protectedReleaseFrames||frame.hookfangGrowth||frame.surgingScalesChanges||frame.surgingScalesPlayFrameId||frame.statChanges||frame.shopStatChanges||frame.globalChanges||frame.discardGemSourceFrameId||frame.discardGemActor||frame.discardHistoryActor||frame.triggerKeyword==='REBORN'||['BG28_303','BG28_303_G','BG32_340','BG32_340_G','BG36_511','BG36_511_G','BG31_HERO_005p','TB_BaconShop_HP_052','BG31_HERO_811p','BG31_HERO_811p2','BG35_MagicItem_817t','BG28_518','BG28_521','BG33_899','EBG_Spell_032','TB_BaconShop_HP_702t','BG28_601','BG28_606','BG28_604','BG35_MagicItem_733t','BG33_319t','BG33_319_Gt','BG28_405t','BG28_405_Gt'].includes(frame.cardId)&&['PLAY','POWER'].includes(frame.type)
    ||['BG28_698','BG34_272'].includes(frame.cardId)&&frame.type==='POWER'
    ||frame.painterTrigger||frame.painterPlay||frame.timewarpTribalTrigger||frame.timewarpTribalPlay||frame.statMarkChanges||frame.clunkerDonors
    ||frame.type==='PLAY'&&/^BG31_300(?:_G)?$/.test(frame.cardId||'')
    ||frame.type==='POWER'&&['BG37_311','BG37_320','BG37_900','BG28_814'].includes(frame.cardId)
    ||frame.type==='POWER'&&frame.cardId==='BG37_Giant_889'
    ||frame.type==='PLAY'&&['BG37_311','BG37_320','BG37_900','BG37_901','BG28_814','BG33_817','BG35_149'].includes(frame.cardId)
    ||frame.heldSeasonSpellStats
    ||['PLAY','POWER'].includes(frame.type)&&frame.cardId===require('./brain/season15/brann-prize').CARD_ID
    ||['PLAY','POWER'].includes(frame.type)&&frame.cardId?.startsWith('BG31_HERO_801pt')
      &&require('./data/season15-hero-sources').isBattlecruiserUpgrade(frame.cardId)
    ||frame.type==='POWER'&&this.frames.some(f=>f.type==='PLAY'&&f.cardId==='BG37_901'&&f.owner===frame.owner)
    ||frame.type==='POWER'&&['BG34_Treasure_607','BG34_Treasure_940','BG34_Treasure_933'].includes(frame.cardId)
    ||frame.type==='POWER'&&frame.cardId==='TB_BaconShop_DragBuy_Spell'
    ||frame.type==='POWER'&&frame.cardId==='TB_BaconShop_HP_022'
    ||frame.type==='POWER'&&['BG31_815','BG31_815_G'].includes(frame.cardId)
     &&this.frames.some(parent=>parent.type==='POWER'&&parent.cardId==='TB_BaconShop_HP_022')
    ||frame.nagaThresholdSource
    ||['PLAY','POWER'].includes(frame.type)&&(scheduledReturnMarkers.has(frame.cardId)
      ||['BG37_Giant_880','BG34_Treasure_932','BG34_Giant_324t','BG34_Giant_324_Gt','BGS_Treasures_006','BG28_886'].includes(frame.cardId))
    ||frame.type==='PLAY'&&frame.cardId&&(require('./brain/battlecry-resource').supplierIds.has(frame.cardId)
      ||require('./data/season15-timewarp').sequentialMinionDiscoveries.has(frame.cardId))
    ||frame.handMinionPlay&&['BG36_332','BG36_332_G','BG36_341','BG36_341_G'].includes(frame.cardId)
    ||['PLAY','POWER'].includes(frame.type)&&require('./brain/inherited-magnetic-end-turn').isPaidTimedDonor(frame.cardId)
    ||frame.type==='POWER'&&/^BG(?:36_330|31_320|27_084|30_123)(?:_G)?$/.test(frame.cardId||'')
    ||frame.type==='POWER'&&frame.cardId&&['generate-random-minion','generate-tavern-spell','discard-for-blood-gems']
     .includes(_reqDataActivatedEffects().activationProfile(frame.cardId)?.kind)
    ||frame.type==='POWER'&&_reqDataActivatedEffects().activationProfile(frame.cardId)?.clientBuild
    ||frame.type==='POWER'&&frame.cardId==='BG20_GEM_No_Impact'
     &&this.frames.some(f=>f.owner===frame.owner&&(f.type==='POWER'&&f.cardId==='BG28_698'
      ||f.timewarpTribalTrigger&&/^BG37_Giant_815(?:_G)?$/.test(f.cardId)))
    ||frame.murlocQualitySaleRoot||frame.playedMinionResourceCounters?.length||frame.turnStartShopDiscount?.writes.length||frame.bountyShopSale
    ||require('./brain/season15/timewarped-huhuran').retain(frame,this.frames)
    ||frame.cardId==='BG31_HERO_006p'&&frame.type==='PLAY'
    ||frame.coupledMinionSale||frame.knownMinionSale||['PLAY','POWER'].includes(frame.type)&&frame.cardId==='TB_BaconShop_DragSell'
    ||frame.secretMinions?.length||frame.cubeReplacement||frame.openingDiscoveryTurn||frame.globeStartTurn||frame.type==='TRIGGER'&&frame.cardId==='BG36_307pe'
    ||frame.cardId==='TB_BaconShop_CheckTriples'&&frame.type==='POWER'
    ||frame.type==='TRIGGER'&&frame.triggerKeyword==='DEATHRATTLE'&&['BG30_125','BG30_125_G'].includes(frame.cardId)
     &&this.frames.some(f=>f.owner===frame.owner&&(f.type==='PLAY'&&(f.entityId===frame.entityId||f.cardId==='BG28_604')
      ||f.type==='POWER'&&f.cardId==='TB_BaconShop_HP_702t'))
    ||frame.type==='TRIGGER'&&['BG34_692','BG34_692_G'].includes(frame.cardId)
     &&this.frames.some(f=>f.type==='PLAY'&&f.cardId==='BG28_604'&&f.owner===frame.owner)
    ||frame.cardId==='BG36_MagicItem_204'&&frame.type==='TRIGGER'
     &&this.frames.some(f=>f.owner===frame.owner&&(f.type==='POWER'&&['BG28_604','BG35_MagicItem_733t','BG36_511','BG36_511_G'].includes(f.cardId)
      ||f.type==='PLAY'&&['BG28_303','BG28_303_G','BG32_340','BG32_340_G'].includes(f.cardId)))
    ||['BG25_HERO_100_Buddy','BG25_HERO_100_Buddy_G','BG25_399','BG25_399_G','BG34_633','BG34_633_G','BG34_170','BG34_170_G','TB_BaconShop_HP_103','TB_BaconShop_HP_053','BG22_HERO_200p','BG20_HERO_283p_t1','BG20_HERO_283p_t2','BG20_HERO_283p_t3'].includes(frame.cardId)&&['TRIGGER','POWER'].includes(frame.type)
    ||frame.type==='POWER'&&['BG28_607','BG36_880','EBG_Spell_037','BGS_Treasures_011','EBG_Spell_038','BG28_849','BG36_621','BG36_621_G'].includes(frame.cardId)
   ||frame.battlecryPurchaseCreditUse||combatIncomeTrigger(frame)||require('./brain/season15/elemental-keyword-recruit').retain(frame,this.frames)
    ||require('./brain/season15/timewarp-reflection').retain(frame)
    ||frame.type==='TRIGGER'&&(['BG36_MagicItem_406','TB_BaconShop_HP_057'].includes(frame.cardId)||frame.cardId==='BG30_MagicItem_891'&&frame.effectIndex===17
     ||require('./brain/trinket-specialists').oldCandlestick.isSourceFrame(frame))
    ||frame.felboarMeal?.remaining[0]===0||frame.felboarMealRoot||frame.consumeGroup?.meals.length||frame.dreamInquisitorDamage
    ||gemArrivalFrame||rallyReplayFrame||baitRoot(frame)||['ATTACK','TRIGGER'].includes(frame.type)&&this.frames.some(baitRoot))){
   this.identityFrames.push({...ended,parents:this.frames.map(f=>({frameId:f.frameId,type:f.type,entityId:f.entityId,
    cardId:f.cardId,owner:f.owner,targetId:f.targetId,triggerKeyword:f.triggerKeyword,channel:f.channel,line:f.line}))});
   if(this.identityFrames.length>32)this.identityFrames.shift();
  }
  if(frame.actionId){this.actions.push(ended);if(this.actions.length>64)this.actions.shift();}
  return ended;
 }
 tag(entity,tag,prev,value,{initial,source,hadPrevious=true,game=null,clientBuild=null}={}){
  const t=entity.tags||{},leafFrame=this.frames.at(-1);
  if(tag==='ZONE'||tag==='TAG_SCRIPT_DATA_NUM_1'){
   const mission=this.frames.findLast(frame=>frame.missionHandReward);
   if(mission)require('./brain/season15/travel-winner-receipt').observe(mission,entity,tag,prev,value,initial,source);
  }
  // Some recruit refreshes finish as applied task fragments, with no
  // separate outer PLAY delimiter. Preserve the game's own option receipt.
  if(tag==='NUM_OPTIONS_PLAYED_THIS_TURN'&&!initial&&Number.isSafeInteger(prev)&&value===prev+1
   &&t.CARDTYPE==='PLAYER'&&leafFrame?.ordinarySpendKind==='refresh'&&leafFrame.type==='PLAY'
   &&leafFrame.owner===t.PLAYER_ID&&source?.channel==='PowerTaskList'&&this.taskBelongsTo(leafFrame.taskListId))
   leafFrame.refreshOptionLine=source.line;
  if(tag==='BACON_REDUCE_BUY_COST'||tag==='COST')turnStartShopDiscount.tag(this,entity,tag,prev,value,source);
  const season15=(clientBuild===260747||clientBuild===258741),spendKeywordObservation=season15&&temporarySpendKeywords.FORMS.has(entity.cardId)
   ?temporarySpendKeywords.tag(entity,tag,prev,value,{initial,source,game},require('./data/current-bonus-keywords').keysForBuild(clientBuild)):null;
  if(season15&&source?.channel==='PowerTaskList'&&leafFrame?.type==='POWER'){
   const clunker=require('./brain/season15/clunker-junker');
   if(clunker.IDS.has(leafFrame.cardId))clunker.recordResolutionTag(leafFrame,entity,tag,prev,value,source.line);
  }
  const ordinarySpendObservation=season15&&ordinarySpendEffects.FORMS.has(entity.cardId)
   ?ordinarySpendEffects.observeTag(entity,tag,prev,value,{initial,source,game}):null;
  if(season15&&entity.cardId==='BG_ShopBuff')ordinarySpendEffects.recordShopMark(this.frames,entity,tag,prev,value,source,initial);
  if(season15&&entity.cardId==='BG35_150pe'&&leafFrame?.timewarpTribalTrigger)
   require('./brain/demon-bait-growth').recordTimewarpFeedChange(leafFrame,entity,tag,prev,value,source,initial);
  if(season15&&entity.cardId==='BG28_814e')
   require('./brain/season15/reverberdrake').recordRoarChange(leafFrame,entity,tag,prev,value,source,initial);
  const activationKeywordMove=season15&&temporarySpendKeywords.activationMarkMove(entity,tag,source,game);
  if(season15&&tag==='418')tag=temporarySpendKeywords.GROSS;
  // A revival can replace CREATOR with the dead minion before the frame closes.
  if(tag==='CREATOR'&&leafFrame?.secretMinions&&value===leafFrame.entityId
   &&source?.channel==='PowerTaskList'&&t.CARDTYPE==='MINION'&&t.CONTROLLER===leafFrame.owner
   &&entity.zoneTransitions?.some(z=>z.initial&&z.to==='PLAY'&&z.cardId===entity.cardId&&z.channel==='PowerTaskList'
    &&z.causes?.at(-1)?.frameId===leafFrame.frameId)
   &&!leafFrame.secretMinions.some(row=>row.entityId===entity.id))
   leafFrame.secretMinions.push({entityId:entity.id,cardId:entity.cardId,line:source.line});
  if(initial&&!activationKeywordMove)return;
  if(season15&&tag==='EXHAUSTED'&&/^BG37_011(?:_G)?$/.test(entity.cardId||''))
   _reqBrainSeason15TimewarpTribalPlay().recordSovereignRearm(this.frames,entity,tag,prev,value,source);
  if(season15&&/^BG37_Giant_894(?:_G)?$/.test(entity.cardId||''))
   _reqBrainSeason15TimewarpTribalPlay().recordDeathrattleImprovement(this.frames,entity,tag,prev,value,source);
  if(openingDiscovery.FACTORIES[leafFrame?.cardId]&&leafFrame.openingDiscoveryTiming==='acquisition'
   &&entity.id===leafFrame.entityId&&entity.cardId===leafFrame.cardId&&t.CONTROLLER===leafFrame.owner
   &&tag==='TAG_SCRIPT_DATA_NUM_1'&&source?.channel==='PowerTaskList'
   &&(!this.hasTaskMetadata||this.taskBelongsTo(leafFrame.taskListId)))
   leafFrame.factorySlot={dbfId:value,line:source.line};
  if(leafFrame?.hearthAssignments&&source?.channel==='PowerTaskList'&&t.CARDTYPE==='MINION'&&t.ZONE==='HAND'
   &&t.CONTROLLER===leafFrame.owner&&['ATK','HEALTH'].includes(tag)
   &&(!this.hasTaskMetadata||this.taskBelongsTo(leafFrame.taskListId)))
   leafFrame.hearthAssignments.push({entityId:entity.id,cardId:entity.cardId,tag,value,line:source.line});
  if(leafFrame?.winnersBread&&source?.channel==='PowerTaskList')
   require('./brain/winners-bread').observeChange(leafFrame,entity,tag,prev,value,source.line);
  if(entity.cardId==='BG37_009e'&&tag==='TAG_SCRIPT_DATA_NUM_1'&&Number.isInteger(value)&&value>=0&&prev-value===1
   &&leafFrame?.type==='TRIGGER'&&leafFrame.entityId===entity.id&&leafFrame.cardId===entity.cardId
   &&leafFrame.owner===t.CONTROLLER&&source?.channel==='PowerTaskList')
   leafFrame.battlecryPurchaseCreditUse={before:prev,after:value,line:source.line};
  if((leafFrame?.consumeGroup||leafFrame?.consumeClaw)&&source?.channel==='PowerTaskList')recordGroup(leafFrame,entity,tag,prev,value);
  if(source?.channel==='PowerTaskList'&&entity.cardId==='BG_Consumed')
   recordSpellAttachment(leafFrame,entity,tag,prev,value);
   // A second Captain updates the shared enchantment created by the first.
   if(entity.cardId==='BG33_826e'&&t.CARDTYPE==='ENCHANTMENT'&&t.ZONE==='PLAY'
    &&source?.channel==='PowerTaskList'&&leafFrame?.type==='TRIGGER'&&leafFrame.owner===t.CONTROLLER
    &&['BG33_826','BG33_826_G'].includes(leafFrame.cardId)
    &&['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(tag)
    &&Number.isSafeInteger(prev)&&Number.isSafeInteger(value)&&value>prev)
    (leafFrame.statMarkChanges??=[]).push({id:entity.id,attached:t.ATTACHED,tag,value,prev,line:source.line});
  const meal=leafFrame?.felboarMeal;
  if(meal&&source?.channel==='PowerTaskList'){
   if(entity.id===leafFrame.entityId){
    if(tag==='TAG_SCRIPT_DATA_NUM_1')meal.remaining.push(value);
    if(tag==='ATK')meal.after.attack=value;
    if(tag==='HEALTH')meal.after.health=value;
   }
   if(tag==='ZONE'&&prev==='PLAY'&&value==='REMOVEDFROMGAME'&&t.CARDTYPE==='MINION'&&t.CONTROLLER!==leafFrame.owner)
    meal.departures.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,attack:t.ATK,health:t.HEALTH});
   if(t.CARDTYPE==='ENCHANTMENT')recordMealAttachment(leafFrame,entity,tag,prev,value);
  }
  if(t.ZONE==='PLAY'&&source?.channel==='PowerTaskList'&&tag.startsWith('TAG_SCRIPT_DATA_NUM_')
   &&(t.CARDTYPE==='BATTLEGROUND_TRINKET'||t.CARDTYPE==='MINION'
    &&require('./brain/played-minion-resource').isSeason15MinionSource(entity.cardId))
   &&require('./brain/played-minion-resource').counterSlots(entity.cardId).includes(Number(tag.at(-1)))){
   const play=this.frames.findLast(f=>f.handMinionPlay&&f.owner===t.CONTROLLER);
   if(play)(play.playedMinionResourceCounters??=[]).push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,
    slot:Number(tag.at(-1)),prev,value,line:source.line});
  }
  if(tag==='ZONE'&&prev==='SETASIDE'&&value==='HAND'&&leafFrame?.type==='TRIGGER'
   &&leafFrame.cardId==='TB_BaconShop_8P_PlayerE'&&leafFrame.owner===t.CONTROLLER&&source?.channel==='PowerTaskList'){
   const flag=t.BACON_AWAITING_HAND_PROTECTED_SPAWN,observed=entity.tagSources?.BACON_AWAITING_HAND_PROTECTED_SPAWN;
   if(flag===1||flag===0&&observed?.channel==='PowerTaskList'&&observed.line>leafFrame.line)leafFrame.protectedHandRelease=true;
  }
  if(source?.channel==='PowerTaskList'&&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'&&['ATK','HEALTH'].includes(tag)){
   // Applied stat tags can arrive in a sibling frame after the visual trigger.
   const choice=this.frames.findLast(f=>f.hookfangGrowth&&f.owner===t.CONTROLLER);
   if(choice)choice.hookfangGrowth.changes.push({entityId:entity.id,cardId:entity.cardId,tag,prev,value,line:source.line});
  }
  const scheduled=this.frames.findLast(f=>f.scheduledStatChanges);
  if(leafFrame?.type==='ATTACK'&&!leafFrame.targetId&&entity.id===game?.id&&tag==='PROPOSED_DEFENDER'
   &&source?.channel==='PowerTaskList'&&leafFrame.channel===source.channel&&Number.isSafeInteger(value)&&value>0)
   leafFrame.targetId=value;
  if(leafFrame?.shopStatChanges&&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'&&t.CONTROLLER!==leafFrame.owner
   &&['ATK','HEALTH'].includes(tag)&&source?.channel==='PowerTaskList')
   leafFrame.shopStatChanges.push({id:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,prev,value,line:source.line});
  if(source?.channel==='PowerTaskList'){
   if(entity.cardId==='BG25_011pe'&&['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(tag)&&t.CARDTYPE==='ENCHANTMENT'
    &&t.ZONE==='PLAY'&&leafFrame&&leafFrame.owner===t.CONTROLLER&&leafFrame.channel===source.channel){
    const cast=this.frames.find(f=>f.butcheringAuraChanges&&f.owner===t.CONTROLLER);
    if(cast)cast.butcheringAuraChanges.push({entityId:entity.id,attached:t.ATTACHED,tag,prev:prev??null,value,line:source.line,frameId:leafFrame.frameId});
   }
   const player=t.CARDTYPE==='PLAYER',button=t.CARDTYPE==='GAME_MODE_BUTTON',axis=player?GEM_QUALITY_TAGS.get(String(tag)):null,
    kind=player&&['3873','BATTLECRIES_TRIGGERED_THIS_GAME'].includes(String(tag))?'history'
     :t.CARDTYPE==='ENCHANTMENT'&&SCARS_MARKS.has(entity.cardId)&&tag==='TAG_SCRIPT_DATA_NUM_2'?'scars'
     :tag==='BACON_FREE_REFRESH_COUNT'&&(player||button&&entity.cardId==='TB_BaconShop_8p_Reroll_Button'
      ||t.CARDTYPE==='ENCHANTMENT'&&t.ZONE==='PLAY'&&entity.cardId===require('./brain/health-cost').FREE_REFRESH_PLAYER_ENCHANTMENT)?'free-refresh'
     :tag==='COST'&&button&&/^TB_BaconShopTechUp\d+_Button$/.test(entity.cardId)?'upgrade-cost'
     :tag==='TAG_SCRIPT_DATA_NUM_1'&&entity.cardId==='BG36_520t'&&t.CARDTYPE==='SPELL'&&t.ZONE==='HAND'?'chest-countdown'
     :axis?'gem-quality':null,
    cast=kind&&this.frames.find(f=>f.surgingScalesChanges&&f.owner===t.CONTROLLER);
   if(cast)cast.surgingScalesChanges.push({kind,entityId:entity.id,cardId:entity.cardId,...(axis?{axis}:{}),
    prev:prev??null,value,line:source.line,leafFrameId:leafFrame?.frameId,
    targetFrameId:this.frames.findLast(f=>f.surgingScalesPlayFrameId===cast.frameId)?.frameId});
  }
  if(leafFrame?.globalChanges&&t.CARDTYPE==='PLAYER'&&t.CONTROLLER===leafFrame.owner
   &&GEM_QUALITY_TAGS.has(String(tag))&&source?.channel==='PowerTaskList')
   leafFrame.globalChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    axis:GEM_QUALITY_TAGS.get(String(tag)),prev:prev??null,value,line:source.line,channel:source.channel});
  if(leafFrame?.globalChanges&&t.CARDTYPE==='PLAYER'&&t.CONTROLLER===leafFrame.owner
   &&['4639','DEATHRATTLES_TRIGGERED_THIS_GAME',String(sourceCounters[4639])].includes(String(tag))&&source?.channel==='PowerTaskList')
   leafFrame.globalChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    key:'DeathrattlesTriggeredThisGame',prev:prev??null,value,line:source.line,channel:source.channel});
  const spellQualityKey=SPELL_QUALITY_TAGS.get(String(tag));
  if(leafFrame?.globalChanges&&t.CARDTYPE==='PLAYER'&&t.CONTROLLER===leafFrame.owner
   &&spellQualityKey&&source?.channel==='PowerTaskList')
   leafFrame.globalChanges.push({entityId:entity.id,owner:t.CONTROLLER,tag,key:spellQualityKey,
    prev:prev??null,value,line:source.line,channel:source.channel});
  if(leafFrame?.deityChanges&&t.CARDTYPE==='PLAYER'&&t.CONTROLLER===leafFrame.owner
   &&DEITY_STAT_TAGS.has(String(tag))&&source?.channel==='PowerTaskList')
   leafFrame.deityChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    axis:DEITY_STAT_TAGS.get(String(tag)),prev:prev??null,value,line:source.line,channel:source.channel});
  if(leafFrame?.counterChanges&&entity.id===leafFrame.entityId&&entity.cardId===leafFrame.cardId
   &&t.CONTROLLER===leafFrame.owner&&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'
   &&['TAG_SCRIPT_DATA_NUM_1',String(sourceCounters.TAG_SCRIPT_DATA_NUM_1)].includes(String(tag))&&source?.channel==='PowerTaskList')
   leafFrame.counterChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    prev:prev??null,value,line:source.line,channel:source.channel});
  if(t.CARDTYPE==='PLAYER'&&['4768','CARDS_DISCARDED_THIS_GAME'].includes(String(tag))&&source?.channel==='PowerTaskList')
   for(const frame of this.frames)if(frame.owner===t.CONTROLLER&&['POWER','PLAY','TRIGGER'].includes(frame.type))frame.discardHistoryActor=true;
  const discardGemSource=this.frames.findLast(f=>f.cardId==='BG30_MagicItem_402'&&f.statChanges);
  if(discardGemSource&&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'&&t.CONTROLLER===discardGemSource.owner
   &&['ATK','HEALTH','DAMAGE'].includes(tag)&&source?.channel==='PowerTaskList')
   discardGemSource.statChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    prev:prev??null,value,line:source.line,channel:source.channel,causeFrameId:leafFrame?.frameId,
    causeCardId:leafFrame?.cardId,causeEffectCardId:leafFrame?.effectCardId,causeTargetId:leafFrame?.targetId});
  const growthRecipient=leafFrame?.minionArrivalStats?t.ZONE==='PLAY'
   :DEITY_HAND_IDS.has(leafFrame?.cardId)?['BGFYM_000','BGFYM_011'].includes(entity.cardId)&&t.ZONE==='PLAY'
   :HAND_GROWTH_IDS.has(leafFrame?.cardId)?entity.id!==leafFrame.entityId&&t.ZONE==='PLAY':leafFrame?.cardId==='BG36_MagicItem_216'
   ?['BG25_008','BG25_008_G'].includes(entity.cardId)&&['PLAY','HAND'].includes(t.ZONE)
   :entity.id===leafFrame?.entityId&&(HISTORY_SELF_IDS.has(leafFrame?.cardId)||BATTLECRY_HISTORY_SELF_IDS.has(leafFrame?.cardId)?['PLAY','HAND'].includes(t.ZONE):t.ZONE==='PLAY');
  if(leafFrame?.heldSeasonSpellStats && source?.channel==='PowerTaskList' && t.CARDTYPE==='MINION'
   &&t.ZONE==='PLAY'&&['ATK','HEALTH'].includes(tag))
   leafFrame.heldSeasonSpellStats.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,prev,value,line:source.line});
  if(leafFrame?.statChanges&&growthRecipient&&t.CARDTYPE==='MINION'
   &&t.CONTROLLER===leafFrame.owner&&['ATK','HEALTH'].includes(tag)&&source?.channel==='PowerTaskList')
   leafFrame.statChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    prev:prev??null,value,line:source.line,channel:source.channel});
  if(scheduled&&t.CARDTYPE==='MINION'&&t.ZONE==='PLAY'&&t.CONTROLLER===scheduled.owner
   &&['ATK','HEALTH'].includes(tag)&&source?.channel==='PowerTaskList'
   &&(leafFrame===scheduled||leafFrame?.cardId==='BG31_881te3'&&leafFrame.owner===scheduled.owner))
   scheduled.scheduledStatChanges.push({entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,tag,
    prev:prev??null,value,line:source.line,channel:source.channel,gameTurn:game?.tags?.TURN,gameStep:game?.tags?.STEP});
  if(scheduled?.scheduledStatAttachments&&entity.cardId==='BG31_881te3'&&t.CARDTYPE==='ENCHANTMENT'&&t.ZONE==='PLAY'
   &&t.CONTROLLER===scheduled.owner&&t.CREATOR===scheduled.entityId&&t.CREATOR_DBID===117578
   &&source?.channel==='PowerTaskList'&&(leafFrame===scheduled||leafFrame?.entityId===entity.id)
   &&['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(tag)){
   const original=Number.isSafeInteger(prev)?prev:t.ATTACHED&&entity.tagSources?.ZONE?.line>scheduled.line?0:null;
   scheduled.scheduledStatAttachments.push({entityId:t.ATTACHED,enchantmentEntityId:entity.id,owner:t.CONTROLLER,
    tag:tag.endsWith('1')?'ATK':'HEALTH',prev:original,value,line:source.line,gameTurn:game?.tags?.TURN});
  }
  const hero=t.CARDTYPE==='HERO'&&['HEALTH','DAMAGE','ARMOR'].includes(tag),
   counter=t.CARDTYPE==='MINION'&&COUNTERS.has(entity.cardId)&&tag==='TAG_SCRIPT_DATA_NUM_1',
   randomRefreshMark=entity.cardId==='BG34_854pe'&&t.CARDTYPE==='ENCHANTMENT'&&t.ZONE==='PLAY'
    &&['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].includes(tag)
    &&leafFrame&&leafFrame.owner===t.CONTROLLER&&source?.channel==='PowerTaskList',
   free=t.CARDTYPE==='PLAYER'&&tag==='BACON_FREE_REFRESH_COUNT',
   gold=t.CARDTYPE==='PLAYER'&&(GOLD_TAGS.has(tag)||season15&&tag===temporarySpendKeywords.GROSS);
  if(!hero&&!counter&&!free&&!gold&&!randomRefreshMark&&!spendKeywordObservation&&!ordinarySpendObservation&&!activationKeywordMove)return;
  let prevBasis='observed-tag';
  if(prev==null&&!hadPrevious){
   const s=entity.tagSnapshot,publicComplete=s?.complete===true&&s.cardId===entity.cardId&&['public','local-known'].includes(s.visibility),
    playerComplete=s?.complete===true&&s.kind==='player'&&t.PLAYER_ID===t.CONTROLLER;
   if(publicComplete&&['DAMAGE','ARMOR'].includes(tag)
    ||(free||gold&&!['MAXRESOURCES','BACON_MAX_RESOURCES','3148'].includes(tag))&&playerComplete){prev=0;prevBasis='complete-visible-zero-default';}
  }
  const leaf=this.frames.at(-1),action=this.frames.findLast(f=>f.actionId!=null),
   taskBound=!!action&&(!this.hasTaskMetadata||this.taskBelongsTo(action.taskListId));
  const sameStealPower=action?.cardId==='TB_BaconShop_HP_049'&&leaf?.type==='POWER'
   &&leaf.entityId===action.entityId&&leaf.cardId===action.cardId;
  const samePaidPower=tag===temporarySpendKeywords.GROSS&&action?.ordinarySpendKind&&leaf?.type==='POWER'
   &&leaf.owner===action.owner&&leaf.entityId===action.entityId&&leaf.cardId===action.cardId;
  const refreshCast=randomRefreshMark&&leaf.type==='POWER'&&this.frames.findLast(f=>f.type==='PLAY'
   &&f.entityId===leaf.entityId&&f.cardId===leaf.cardId&&f.owner===leaf.owner&&f.channel===leaf.channel);
  const refreshReplay=randomRefreshMark&&leaf.type==='POWER'&&this.frames.findLast(f=>f.type==='POWER'
   &&f.cardId==='TB_BaconShop_HP_022'&&f.targetId===leaf.entityId&&f.owner===leaf.owner);
  this.events.push({sequence:++this.sequence,actionId:action?.actionId??null,entityId:entity.id,cardId:entity.cardId,owner:t.CONTROLLER,
   tag,prev:prev??null,value,prevBasis,taskBound,primary:taskBound&&(leaf?.frameId===action.frameId||sameStealPower||samePaidPower),leafCardId:leaf?.cardId??null,
   ...(hero&&leaf?{leafEntityId:leaf.entityId,leafOwner:leaf.owner,leafFrameId:leaf.frameId}:{}),
   taskListId:this.taskContext?.id??null,primaryBasis:taskBound?(this.hasTaskMetadata?'linked-applied-task':'observed-power-block-no-task-metadata'):'applied-task-context-unbound',
   channel:source?.channel??null,line:source?.line??null,
   ...(randomRefreshMark?{causes:[refreshReplay,refreshCast,leaf].filter(Boolean).map(f=>({
    frameId:f.frameId,type:f.type,entityId:f.entityId,cardId:f.cardId,owner:f.owner,line:f.line,channel:f.channel,
    targetId:f.targetId,
   }))}:{}),
   ...(spendKeywordObservation||ordinarySpendObservation||activationKeywordMove?{spendKeywordObservation,ordinarySpendObservation,activationKeywordMove,causes:this.frames.map(f=>({
    type:f.type,entityId:f.entityId,cardId:f.cardId,owner:f.owner,frameId:f.frameId,targetId:f.targetId,
   }))}:{}),
   ...(gold?{gameTurn:game?.tags?.TURN??null,gameStep:game?.tags?.STEP??null,
    resources:Object.fromEntries(['RESOURCES','TEMP_RESOURCES','RESOURCES_USED','MAXRESOURCES'].map(k=>[k,
     typeof t[k]==='number'?t[k]:!Object.hasOwn(t,k)&&k!=='MAXRESOURCES'
       &&entity.tagSnapshot?.complete===true&&entity.tagSnapshot.kind==='player'?0:null])),
    causes:this.frames.map(f=>({frameId:f.frameId,type:f.type,entityId:f.entityId,cardId:f.cardId,owner:f.owner,
     line:f.line,channel:f.channel,taskListId:f.taskListId,effectCardId:f.effectCardId??null,
     ...(tag==='BACON_PLAYER_EXTRA_GOLD_NEXT_TURN'&&f.triggerKeyword?{triggerKeyword:f.triggerKeyword}:{}),
     ...(f.magneticIncome?{magneticIncome:f.magneticIncome}:{})}))}:{}),
  });if(this.events.length>256)this.events.shift();
 }
 since(mark){
  const reject=reason=>({known:false,reason,watermark:this.watermark(),events:[],actions:[]});
  if(mark?.schema!=='life-resource-watermark/v1'||mark.streamId!==this.streamId||mark.epoch!==this.epoch
   ||!Number.isSafeInteger(mark.sequence)||mark.sequence<0||mark.sequence>this.sequence
   ||!Number.isSafeInteger(mark.actionSequence)||mark.actionSequence<0||mark.actionSequence>this.actionSequence)
   return reject('life-resource-stream-or-epoch-changed');
  if(this.lost)return reject(this.lost);
  if(this.events.length&&mark.sequence<this.events[0].sequence-1||this.actions.length&&mark.actionSequence<this.actions[0].actionId-1)
   return reject('life-resource-events-overwritten');
  return {known:true,watermark:this.watermark(),events:this.events.filter(e=>e.sequence>mark.sequence).map(e=>({...e})),
   actions:this.actions.filter(a=>a.actionId>mark.actionSequence).map(a=>({...a}))};
 }
}
const { captureIdentityFrames } = require('./data/identity-frames');
function captureRebornBirths(state,board,targetId,targetCardId){
 const current=require('./data/current-visible-state');
 return board.filter(row=>row.cardId===targetCardId).flatMap(row=>{
  const raw=state.entities.get(row.id);
  if(raw?.tags.CREATOR!==targetId||raw.tags.HAS_BEEN_REBORN!==1
   ||!current.currentTag(raw,'CREATOR')||!current.currentTag(raw,'HAS_BEEN_REBORN'))return [];
  return [{id:row.id,rebornLine:raw.tagSources.HAS_BEEN_REBORN?.line}];
 });
}
module.exports={LifeResourceEvents,captureIdentityFrames,captureRebornBirths,MINION_ARRIVAL_STATS};
