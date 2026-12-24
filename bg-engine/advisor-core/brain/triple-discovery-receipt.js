'use strict';
const choiceApi = () => require('../bg-choice');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqTripleReward = () => require('./triple-reward');
const _reqRecruitMissions = () => require('./season15/recruit-counter-missions');
const ID='TB_BaconShop_Triples_01',POTENTIAL='BG31_890',FANDRAL='BG31_892',choice=require('./scout-choice-chain'),
 slots=require('../data/current-script-slots'),equal=require('node:util').isDeepStrictEqual;
const isSunkenSpells=cardId=>cardId==='BG28_405t'||cardId==='BG28_405_Gt';
const isChoiceSpell=cardId=>cardId===POTENTIAL||cardId===FANDRAL||isSunkenSpells(cardId);
const performers={BG28_550:104466,BG28_550_G:104467};
const isTavernSpellBattlecry=cardId=>Object.hasOwn(performers,cardId);
const {SEASON_15_BUILD,isSeason15Build,seasonCardData}=require('../data/season-card-data');
const openingPower='TB_BaconShop_HP_044',openingTiers=[3,4],openingTurn=5;
const primalfin={BGS_020:1,TB_BaconUps_089:2};
const isPrimalfin=(id,build,solo)=>solo&&isSeason15Build(build)&&Object.hasOwn(primalfin,id);
const reef=require('../data/season15-reef-discover'),{isReefExplorer}=reef;
const currentRaces=()=>require('../data/current-effective-races');
const poolView=()=>require('../data/pool-view');
const reefServices=()=>({readRaces:currentRaces().read,buildPoolView:poolView().buildPoolView});
const isBattlecryDiscover=(id,build,solo)=>isTavernSpellBattlecry(id)||isPrimalfin(id,build,solo)||isReefExplorer(id,build,solo);
const minionBattlecryOption='murloc-battlecry-discover-option',reefBattlecryOption='uncontrolled-type-battlecry-discover-option',
 spellBattlecryOption='tavern-spell-battlecry-discover-option';
const isBattlecryDiscoverOption=kind=>kind===minionBattlecryOption||kind===reefBattlecryOption||kind===spellBattlecryOption;
const runtime=require('./spell-runtime-context');
const performerBound=(cardId,cardFor)=>{
 const c=cardFor?.(cardId);
 return isTavernSpellBattlecry(cardId)&&c?.dbfId===performers[cardId]&&c?.type==='Minion'
  &&c.set==='Battlegrounds'&&c.text===require('../data/card-catalog.json').records[cardId].printed.templateText;
};
const tavernSpell=c=>['Battleground_spell','Spell'].includes(c?.type)&&c.spellSchool==='TAVERN';
function seasonMinionBound(id,cardFor){
 const f=seasonCardData(SEASON_15_BUILD).catalog.records[id],c=cardFor(id);
 return c?.id===id&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text);
}
function primalfinOffer(state,h,cardFor,owner,quoted=null){
 const tier=quoted?.offerTier??state.heroInfo(state.myHero())?.tier,source=state.entities.get(h.sourceEntityId);
 if(!seasonMinionBound(h.source,cardFor)||source?.cardId!==h.source||source.tags?.CONTROLLER!==owner
  ||h.sourcePlayerId!=null&&h.sourcePlayerId!==owner||!Number.isInteger(tier)||!h.cardIds?.length)return false;
 const {buildPoolView,recruitPoolContext}=poolView();
 const pool=quoted?{mode:'solo',clientBuild:SEASON_15_BUILD,lobbyTribes:quoted.lobbyTribes}:recruitPoolContext({game:state.game()});
 const {cards}=buildPoolView({...pool,tier});
 return h.cardIds.every(id=>cards.some(row=>row.cardId===id&&(row.races.includes('MURLOC')||row.races.includes('ALL'))));
}
function reefContext(state,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 if(!ctx)return null;
 const snap=state.snapshot(),game=state.combatGame(snap.game);
 return {...ctx,availableRaces:game?.availableRaces??snap.availableRaces};
}
function reefOffer(state,h,cardFor,quoted=null){
 if(!isReefExplorer(h?.source,state.parser?.clientBuild,state.parser?.gameType==='GT_BATTLEGROUNDS')
  ||!choiceApi().ownedRecruitChoiceScope(state,h)||h.countMin!==1||h.countMax!==1)return false;
 const source=state.entities.get(h.sourceEntityId),ctx=quoted
  ?{playerId:quoted.context.playerId,tier:quoted.offerTier,availableRaces:quoted.lobbyTribes}:reefContext(state,cardFor);
 if(!ctx||!seasonMinionBound(h.source,cardFor)||source?.cardId!==h.source||source.tags?.CONTROLLER!==ctx.playerId
  ||!quoted&&source.tags.ZONE!=='PLAY')return false;
 const {entities}=choiceApi().captureChoiceOffer(state,cardFor,h);
 return new Set(entities.map(row=>row.id)).size===entities.length
  &&reef.offeredTypes(ctx,entities.map(row=>row.cardId),cardFor,reefServices(),quoted?.missingTypes);
}
const chooseOneKind='discover-choose-one-card';
function sunkenOffer(state,h,cardFor){
 if(!isSunkenSpells(h?.source)||h.countsObserved!==true)return null;
 const choices=choiceApi(),spec=_reqHandKnownSpells().SPECS[h.source],
  scope=choices.ownedRecruitChoiceScope(state,h,{maxSelections:spec.amount}),
  card=cardFor(h.source),source=state.entities.get(h.sourceEntityId);
 if(!scope||card?.id!==h.source||card.dbfId!==spec.dbfId||card.type!==spec.type||card.set!==spec.set
  ||card.text!==spec.text||card.spellSchool!=='SPELLCRAFT'||source?.cardId!==h.source
  ||source.tags.CONTROLLER!==scope.playerId||source.tags.ZONE==='HAND')return null;
 const offer=choices.captureChoiceOffer(state,cardFor,h);
 return new Set(offer.entities.map(row=>row.id)).size===offer.entities.length
  &&offer.entities.every(row=>{const c=cardFor(row.cardId);return !!c&&c.id===row.cardId&&c.set==='Battlegrounds'&&tavernSpell(c);})?offer:null;
}
function sunkenSelection(state,h,outcome,cardFor){
 const result={schema:'tavern-spellcraft-discovery-result/v1',kind:'discover-tavern-spell',
  choiceId:h.id,sourceEntityId:h.sourceEntityId,sourceCardId:h.source,status:'selection-unobserved',
  selectionConfirmed:false,actualGainConfirmed:false,arrivals:[],actorConfidence:outcome?.actorConfidence??'unknown'};
 const offer=sunkenOffer(state,h,cardFor);
 if(!offer)return result;
 const owner=h.playerId,stages=choice.selectionStages(h,h.sourceEntityId,state.gameId,state.turn,owner);
 result.status=stages.sent?'selection-sent':'choice-opened';
 const ids=stages.authIds;
 if(!stages.sent||!stages.authoritative||new Set(ids).size!==ids.length
  ||stages.sentIds.length!==ids.length||new Set(stages.sentIds).size!==ids.length
  ||!stages.sentIds.every(id=>ids.includes(id)))return result;
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityIds:ids});
 result.arrivals=ids.flatMap(id=>{
  const cardId=offer.entities.find(row=>row.id===id)?.cardId,unit=state.entities.get(id);
  if(!cardId||unit?.cardId!==cardId||unit.tags.CONTROLLER!==owner||unit.tags.CREATOR!==h.sourceEntityId
   ||!['SPELL','BATTLEGROUND_SPELL'].includes(unit.tags.CARDTYPE))return [];
  const sourceFrame=f=>['PLAY','POWER'].includes(f.type)&&f.channel==='PowerTaskList'&&f.cardId===h.source
   &&f.entityId===h.sourceEntityId&&f.owner===owner,
   move=unit.zoneTransitions?.find(z=>z.cardId===cardId&&z.to==='HAND'&&z.channel==='PowerTaskList'&&z.causes?.some(sourceFrame));
  return move?[{arrivalEntityId:id,cardId,arrivalLine:move.line,frames:move.causes.filter(sourceFrame)}]:[];
 });
 result.actualGainConfirmed=result.arrivals.length===ids.length;
 if(result.arrivals.length)result.status=result.actualGainConfirmed?'payout-observed':'partial-payout';
 return result;
}
function potentialOffer(rows,cardFor){
 const definitions=rows.map(id=>cardFor?.(id));
 const tier=definitions[0]?.techLevel;
 if(!Number.isInteger(tier)||definitions.some(c=>c?.techLevel!==tier))return null;
 if(definitions.every(require('./copy-eligibility').battlegroundMinionDefinition))return {kind:'discover-current-tier-minion',tier};
 if(definitions.every(tavernSpell))return {kind:'discover-current-tier-tavern-spell',tier};
 return null;
}
function ordinarySelectionEligibility(sourceCardId,rows,cardFor){
 const spec=_reqHandKnownSpells().SPECS[sourceCardId];
 const {battlegroundMinionDefinition}=require('./copy-eligibility');
 return spec?.kind==='discover-minion'&&rows.length>0&&rows.every(row=>{
  const c=cardFor?.(row.cardId??row),keyword=spec.filter?.toUpperCase();
  return battlegroundMinionDefinition(c)&&(spec.fixedTier==null||c.techLevel===spec.fixedTier)
   &&(!keyword||c.tags?.[keyword]===1||c.mechanics?.includes(keyword))
   &&(!spec.race||c.races?.includes(spec.race)||c.races?.includes('ALL'));
 });
}
function openingRewardOrigin(state,reward){
 if(!isSeason15Build(state.parser.clientBuild)||state.parser.gameType!=='GT_BATTLEGROUNDS'
  ||reward?.cardId!==ID)return null;
 const owner=state.humanPlayer()?.playerId,t=reward.tags,source=state.entities.get(t.CREATOR);
 const power=seasonCardData(SEASON_15_BUILD).card(openingPower),tier=slots.read(reward,1).value;
 if(source?.cardId!==openingPower||source.tags.CONTROLLER!==owner||t.CONTROLLER!==owner
  ||t.CREATOR_DBID!==power.dbfId||t.CARDTYPE!=='SPELL'||!Number.isInteger(tier)||tier<1||tier>7)return null;
 const move=reward.zoneTransitions?.find(move=>move.cardId===ID&&move.to==='HAND'&&move.channel==='PowerTaskList'
  &&move.causes?.some(f=>f.type==='TRIGGER'&&f.triggerKeyword==='TRIGGER_VISUAL'&&f.cardId===openingPower
   &&f.entityId===source.id&&f.owner===owner&&f.channel==='PowerTaskList'));
 const frame=move?.causes.find(f=>f.cardId===openingPower&&f.entityId===source.id&&f.owner===owner);
 return frame?{sourceEntityId:source.id,sourceCardId:openingPower,rewardEntityId:reward.id,tier,
  frameId:frame.frameId,arrivalLine:move.line}:null;
}

function openingRewardGrant(state,block){
 if(block.cardId!==openingPower||block.type!=='TRIGGER'||block.triggerKeyword!=='TRIGGER_VISUAL'
  ||block.completedAtSource?.channel!=='PowerTaskList'||!block.completed||state.turn!==openingTurn
  ||!isSeason15Build(state.parser.clientBuild)||state.parser.gameType!=='GT_BATTLEGROUNDS'
  ||block.owner!==state.humanPlayer()?.playerId)return null;
 const rewards=[...state.entities.values()].flatMap(reward=>{
  if(reward.cardId!==ID||reward.tags.ZONE!=='HAND'||reward.tags.CREATOR!==block.entityId)return [];
  const origin=openingRewardOrigin(state,reward);
  return origin?.frameId===block.frameId&&origin.arrivalLine>block.line&&origin.arrivalLine<=block.completedAtSource.line
   ?[origin]:[];
 });
 if(rewards.length!==openingTiers.length||!openingTiers.every(tier=>rewards.some(reward=>reward.tier===tier)))return null;
 rewards.sort((a,b)=>a.arrivalLine-b.arrivalLine);
 return {type:'openingHeroDiscoveryRewards',schema:'opening-hero-discovery-rewards/v1',gameId:state.gameId,turn:state.turn,
  sourceEntityId:block.entityId,sourceCardId:openingPower,sourceFrameId:block.frameId,
  rewards,actualGainConfirmed:true,trainingLabel:false};
}

function currentRewardTierOptions(state,h){
 if(h?.source!==ID||state.parser?.gameType!=='GT_BATTLEGROUNDS')return null;
 const season=require('../data/season-card-data').seasonCardData(state.parser.clientBuild);
 if(!season)return null;
 const scope=choiceApi().ownedRecruitChoiceScope(state,h),source=state.entities.get(h.sourceEntityId);
 if(!scope||source?.cardId!==ID||source.tags.CONTROLLER!==scope.playerId)return null;
 const tier=slots.read(source,1).value,origin=openingRewardOrigin(state,source);
 if(!Number.isInteger(tier)||tier<1||tier>7)return null;
 const creatorId=source.tags.CREATOR,tripleChecker='TB_BaconShop_3ofKindChecke';
 const ordinary=source.tags.CREATOR_DBID===58736&&state.entities.get(creatorId)?.cardId===tripleChecker
  &&source.zoneTransitions?.some(move=>move.cardId===ID&&move.to==='HAND'&&move.channel==='PowerTaskList'
   &&move.causes?.some(frame=>frame.type==='TRIGGER'&&frame.cardId===tripleChecker&&frame.entityId===creatorId&&frame.owner===scope.playerId));
 if(tier!==6&&!origin&&!ordinary)return null;
 const {buildPoolView,recruitPoolContext}=poolView(),poolContext=recruitPoolContext({game:state.game()});
 const pool=poolContext.lobbyTribes?.length?buildPoolView({...poolContext,tier}):null;
 const eligible=pool?.status==='complete'?new Set(pool.cards.filter(row=>row.tier===tier).map(row=>row.cardId)):null;
 const indices=h.entityIds.flatMap((entityId,index)=>{
  const raw=state.entities.get(entityId),cid=h.cardIds?.[index]||raw?.cardId,definition=season.card(cid),
   observedTier=raw?.tags.TECH_LEVEL;
  return definition?.type==='Minion'&&definition.techLevel===tier&&raw?.cardId===cid
   &&(!eligible||eligible.has(cid))
   &&(observedTier==null||observedTier===tier&&require('../data/current-visible-state').currentTag(raw,'TECH_LEVEL'))?[index]:[];
 });
 return {tier,indices,origin};
}
function currentTierSixOptions(state,h){
 const result=currentRewardTierOptions(state,h);
 return result?.tier===6?result.indices:null;
}
function handMinionChoiceScope(state,cardFor){
 const c=state.pendingChoice,choices=choiceApi(),scope=choices.ownedRecruitChoiceScope(state,c);
 if(!scope)return null;
 const candlestick=require('./trinket-specialists').oldCandlestick.choiceScope(state,c,cardFor);
 if(candlestick)return candlestick;
 const {entities}=choices.captureChoiceOffer(state,cardFor,c);
 if(new Set(c.entityIds).size!==entities.length||entities.some(e=>e.cardType!=='Minion'))return null;
 const dark=require('./dark-discovery').isGiftChoice(c.source),
  offers=entities.map(({id,cardId})=>{
   const entity=state.entities.get(id);
   return dark&&require('./dark-gift-settlement').gildedOffer(state,entity,cardId,scope)
    ?{id,cardId:entity.cardId,gilded:true}:{id,cardId};
  });
 const native=require('./minion-acquisition-native'),spec=_reqHandKnownSpells().SPECS[c.source],
  hero=require('./hero-choice-opener'),
  combatDeath=hero.specFor(c.source,{getCard:cardFor})?.kind==='discover-last-combat-death'
   &&hero.hasMinionDiscoveryPayout(state,c);
 if(spec?.sameTurnPlayDeath&&!require('./tomb-turning').definitionBound(cardFor))return null;
 if(c.source!==ID&&!combatDeath&&!dark&&!_reqRecruitMissions().artisanOffer(state,c,cardFor)
  &&!(native.configs[c.source]?.mode==='discover'&&native.definitionMatches(c.source,cardFor(c.source)))
  &&!ordinarySelectionEligibility(c.source,offers,cardFor))return null;
 return {...scope,offers};
}
function selection(state,h,outcome,cardFor,quoted=null){
 const globe=require('./trinket-specialists').azerothGlobe;
 if(h?.source===globe.ID)return globe.selection(state,h,outcome,cardFor);
 if(isSunkenSpells(h?.source))return sunkenSelection(state,h,outcome,cardFor);
 const demonRule=require('./demon-play-growth'),
  demon=demonRule.isDiscoverySource(h?.source,state.parser?.clientBuild,state.parser?.gameType==='GT_BATTLEGROUNDS'?'solo':null)
   &&demonRule.discoveryDefinition(cardFor?.(h.source));
 const ordinary=h&&_reqHandKnownSpells().SPECS[h.source]?.kind==='discover-minion',
  choiceSpell=isChoiceSpell(h?.source),fandral=h?.source===FANDRAL,performer=isTavernSpellBattlecry(h?.source),
  murloc=isPrimalfin(h?.source,state.parser?.clientBuild,state.parser?.gameType==='GT_BATTLEGROUNDS'),
  missing=isReefExplorer(h?.source,state.parser?.clientBuild,state.parser?.gameType==='GT_BATTLEGROUNDS'),
  artisan=_reqRecruitMissions().isArtisanChoice(state,h);
 if(!h||h.source!==ID&&!ordinary&&!choiceSpell&&!demon&&!performer&&!murloc&&!missing&&!artisan)return null;
 const owner=state.humanPlayer()?.playerId,stages=choice.selectionStages(h,h.sourceEntityId,state.gameId,state.turn,owner),
  potential=h.source===POTENTIAL?potentialOffer(h.cardIds||[],cardFor):null,
  kind=fandral?(h.cardIds?.length>0&&h.cardIds.every(cid=>{
   const c=cardFor?.(cid);return c?.set==='Battlegrounds'&&c.tags?.CHOOSE_ONE===1;
  })?chooseOneKind:null):performer?'discover-tavern-spell':murloc?'discover-murloc-minion':missing?'discover-uncontrolled-type':potential?.kind,
  result={schema:artisan?'artisan-mission-discovery-result/v1':fandral?'fandral-discovery-result/v1':choiceSpell?'potential-discovery-result/v1':ordinary?'ordinary-minion-discovery-result/v1':demon?'demon-battlecry-discovery-result/v1':performer?'tavern-spell-battlecry-discovery-result/v1':murloc?'murloc-battlecry-discovery-result/v1':missing?'uncontrolled-type-battlecry-discovery-result/v1':'triple-discovery-result/v1',choiceId:h.id,sourceEntityId:h.sourceEntityId,sourceCardId:h.source,
   ...(choiceSpell||performer||murloc||missing?{kind}:{}),
   ...(artisan?{offerTier:4}:potential?{offerTier:potential.tier}:{}),
   status:'selection-unobserved',selectionConfirmed:false,actualGainConfirmed:false,actorConfidence:outcome?.actorConfidence??'unknown'};
 if(!stages.offers||h.offerConflict||h.countMin!==1||h.countMax!==1
  ||demon&&!h.cardIds?.every(id=>demonRule.discoveredDemonTier(cardFor(id))!=null)
  ||ordinary&&!ordinarySelectionEligibility(h.source,h.cardIds||[],cardFor)||choiceSpell&&(!kind||h.sourcePlayerId!=null&&h.sourcePlayerId!==owner)
  ||performer&&(!performerBound(h.source,cardFor)||h.sourcePlayerId!==owner||!h.cardIds?.length||!h.cardIds.every(cid=>tavernSpell(cardFor(cid))))
  ||murloc&&!primalfinOffer(state,h,cardFor,owner,quoted)||missing&&!reefOffer(state,h,cardFor,quoted)
  ||artisan&&!_reqRecruitMissions().artisanOffer(state,h,cardFor))return result;
 if(choiceSpell||demon||performer||murloc||missing||artisan)result.status=stages.sent?'selection-sent':'choice-opened';
 if(!stages.sent||!stages.authoritative||stages.sentIds.length!==1||stages.authIds.length!==1||stages.authIds[0]!==stages.sentIds[0])return result;
 const id=stages.authIds[0],cid=h.cardIds?.[stages.optionIds.indexOf(id)],unit=state.entities.get(id);
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:id,selectedCardId:cid,
  ...(demon?{selectedTier:demonRule.discoveredDemonTier(cardFor(cid)),heroDamageSettlement:{status:'unobserved'}}:{})});
 const tierOptions=currentRewardTierOptions(state,h);
 if(tierOptions&&!tierOptions.indices.includes(h.entityIds.indexOf(id)))return result;
 const spellType=['BATTLEGROUND_SPELL','SPELL'].includes(unit?.tags.CARDTYPE),
  typeMatches=fandral?(spellType||unit?.tags.CARDTYPE==='MINION')&&unit.tags.CHOOSE_BOTH===1
   &&require('../data/current-visible-state').currentTag(unit,'CHOOSE_BOTH')
   :kind==='discover-current-tier-tavern-spell'||performer?spellType:unit?.tags.CARDTYPE==='MINION';
 if(!cid||unit?.cardId!==cid||unit.tags.CONTROLLER!==owner||!typeMatches||unit.tags.CREATOR!==h.sourceEntityId)return result;
 const move=unit.zoneTransitions?.find(z=>z.cardId===cid&&z.to==='HAND'&&z.channel==='PowerTaskList'
  &&(!artisan||z.from==='SETASIDE'&&z.line>h.offerLine&&state.parser.completedTaskLists.has(z.taskListId))
  &&z.causes?.some(f=>(artisan?f.type==='TRIGGER'&&f.taskListId===h.taskList&&f.triggerKeyword==='TRIGGER_VISUAL'
   :f.type==='PLAY'||demon&&f.type==='POWER')&&f.cardId===h.source&&f.entityId===h.sourceEntityId&&f.owner===owner));
 if(!move)return result;
 const bothMark=fandral&&state.enchantmentsOn(id).find(mark=>{
  const tags=mark.sourceTags;
  return mark.cardId==='BG31_850e'&&tags.CARDTYPE==='ENCHANTMENT'&&tags.ZONE==='PLAY'
   &&tags.CONTROLLER===owner&&tags.ATTACHED===id&&tags.CREATOR===h.sourceEntityId&&tags.CREATOR_DBID===116221;
 });
 const tombMark=h.source==='BG34_888'&&require('./tomb-turning').appliedAttachment(state,unit,h.sourceEntityId,move);
 const purchase=artisan&&move.causes.find(f=>f.type==='PLAY'&&f.owner===owner
  &&['TB_BaconShop_DragBuy','TB_BaconShop_DragBuy_Spell'].includes(f.cardId));
 if(artisan&&!purchase)return result;
 return {...result,status:'payout-observed',actualGainConfirmed:true,arrivalEntityId:id,arrivalZone:'HAND',currentZone:unit.tags.ZONE,
  ...(tierOptions?.origin?{openingReward:tierOptions.origin,offerTier:tierOptions.tier}:{}),
  ...(bothMark?{chooseBothAttachmentId:bothMark.entityId}:{}),
  ...(tombMark?{playDeathAttachmentId:tombMark}:{}),
  ...(purchase?{purchaseOrigin:{frameId:purchase.frameId,taskListId:purchase.taskListId,line:purchase.line,
   buyerEntityId:purchase.entityId,targetEntityId:purchase.targetId}}:{}),
  ...(demon?{heroDamageSettlement:demonRule.discoveryPayment(state,move,h.sourceEntityId,owner,result.selectedTier,h.source)}:{}),
  arrivalLine:move.line,frames:move.causes.filter(f=>f.entityId===h.sourceEntityId&&f.cardId===h.source&&f.owner===owner)};
}
function battlecryDiscoveryBinding(ctx,action,cardFor,cards){
 const build=ctx?.clientBuild??ctx?.game?.clientBuild,solo=ctx?.mode==='solo',
  murloc=isPrimalfin(action.cardId,build,solo),missing=isReefExplorer(action.cardId,build,solo);
 if(action.kind!=='play'||action.target!=null||!(murloc||missing?seasonMinionBound(action.cardId,cardFor):performerBound(action.cardId,cardFor)))return null;
 const context=runtime.stamp(ctx),source=ctx?.hand.find(e=>e.id===action.entityId&&e.cardId===action.cardId);
 if(!context||source?.tags?.CONTROLLER!==context.playerId||source.tags.ZONE!=='HAND'
  ||source.tags.SILENCED||source.tags.DORMANT)return null;
 if(murloc&&!ctx.board.some(row=>row.id!==source.id&&row.tags?.CONTROLLER===context.playerId
  &&row.tags.CARDTYPE==='MINION'&&row.tags.ZONE==='PLAY'
  &&require('../data/current-activity').read(row,'DORMANT').value===false
  &&currentRaces().read(row,ctx,cardFor)?.races.some(race=>race==='MURLOC'||race==='ALL')))return null;
 const repeat=require('./battlecry-repeat').battlecryRepeats(ctx,cardFor,{source});
 if(repeat.status!=='known'||!Number.isSafeInteger(ctx.handMax))return null;
 const missingTypes=missing?reef.missingTypes(ctx,cardFor,reefServices()):null;
 if(missing&&!missingTypes)return null;
 const lobby=ctx.observedPool?.activeMinionTypes??ctx.availableRaces??ctx.game?.availableRaces;
 const count=repeat.count*(murloc?primalfin[source.cardId]:missing?reef.copies[source.cardId]:source.cardId==='BG28_550_G'?2:1),
  reserved=_reqTripleReward().earnedGoldenReward(source,ctx,cards).handSlots,
  {freeSlots,pendingCount}=require('./trinket-rule-value').protectedSpawnCapacity(
   {...ctx,hand:ctx.hand.filter(row=>row.id!==source.id)},{reservedArrivals:reserved}),
  arrivals=Math.min(count,freeSlots-pendingCount);
 return arrivals>0?{context,sourceEntityId:source.id,sourceCardId:source.cardId,count,arrivals,reserved,
  ...(murloc?{rewardKind:'murloc'}:missing?{rewardKind:'uncontrolled-type',missingTypes}:{}),
  ...(murloc||missing?{offerTier:ctx.tier,lobbyTribes:lobby?.length?[...lobby].sort():null}:{}),
  handMax:ctx.handMax,repeatCount:repeat.count,repeatSources:repeat.sources,consumed:repeat.consumed}:null;
}
function bindBattlecryCandidate(base,ctx,brain){
 const build=ctx.clientBuild??ctx.game?.clientBuild,solo=ctx.mode==='solo',
  murloc=isPrimalfin(base.action.cardId,build,solo),missing=isReefExplorer(base.action.cardId,build,solo);
 if(!isBattlecryDiscover(base.action.cardId,build,solo)||!base.addBoard)return null;
 const bind=node=>{
  const a=base.actionForState?base.actionForState(node):base.action;
  if(!a)return null;
  const expected=battlecryDiscoveryBinding(node,a,id=>brain.card(id),brain.cards);
  return expected?{...a,battlecryDiscoveryExpected:expected,
   reason:`部署并发现最多${expected.arrivals}张${expected.rewardKind==='murloc'?'鱼人随从':missing?'缺少类型的随从':'酒馆法术'}，到账后继续经营`}:a;
 },action=bind(ctx)??base.action;
 const durationForAction=a=>base.durationMs+(a.battlecryDiscoveryExpected?.arrivals??0)*(brain.actionDuration?.('choice')??1400);
 return {...base,action,actionForState:bind,durationForAction,durationMs:durationForAction(action),
  minimumDurationMs:base.durationMs,terminal:true,modelBoundary:murloc?'murloc-battlecry-discover-choices-require-observation':missing?'reef-explorer-discover-choices-require-observation':'tavern-spell-discover-choices-require-observation'};
}
const battlecryOptionKind=e=>e.rewardKind==='murloc'?minionBattlecryOption:e.rewardKind==='uncontrolled-type'?reefBattlecryOption:spellBattlecryOption;
const battlecryOptionValue=(e,count)=>['murloc','uncontrolled-type'].includes(e.rewardKind)
 ?require('./minion-acquisition-native').unnamedAssetValue(count)
 :require('./hero-resource-plan').randomTavernSpellPrior(count);
function battlecryDiscoveryOption(ctx,action,cards){
 const expected=action.battlecryDiscoveryExpected;
 if(!expected||!equal(expected,battlecryDiscoveryBinding(ctx,action,id=>cards?.getCard?.(id,false),cards)))return null;
 return {...expected.context,kind:battlecryOptionKind(expected),sourceEntityId:expected.sourceEntityId,
  sourceCardId:expected.sourceCardId,expected,value:battlecryOptionValue(expected,expected.arrivals),
  pendingCount:expected.arrivals,currentGoldGain:0,actualGainConfirmed:false};
}
function battlecryDiscoveryPending(ctx,e,cards){
 const expected=e.expected,source=ctx.board.find(r=>r.id===e.sourceEntityId&&r.cardId===e.sourceCardId);
 const cardFor=id=>cards?.getCard?.(id,false);
 const {freeSlots,pendingCount}=require('./trinket-rule-value').protectedSpawnCapacity(ctx,{reservedArrivals:expected.reserved});
 return !!source&&e.kind===battlecryOptionKind(expected)
  &&(expected.rewardKind==='murloc'?isPrimalfin(source.cardId,ctx.clientBuild??ctx.game?.clientBuild,ctx.mode==='solo')
   &&seasonMinionBound(source.cardId,cardFor):expected.rewardKind==='uncontrolled-type'
    ?isReefExplorer(source.cardId,ctx.clientBuild??ctx.game?.clientBuild,ctx.mode==='solo')&&seasonMinionBound(source.cardId,cardFor)
    :performerBound(source.cardId,cardFor))
  &&expected.handMax===ctx.handMax&&e.pendingCount===expected.arrivals&&e.pendingCount<=freeSlots-pendingCount
  &&e.value===battlecryOptionValue(expected,e.pendingCount);
}
function validateBattlecryDiscovery(state,action,cardFor,cards){
 const ctx=action.battlecryDiscoveryExpected.rewardKind==='uncontrolled-type'?reefContext(state,cardFor):runtime.fromState(state,cardFor);
 return equal(action.battlecryDiscoveryExpected,battlecryDiscoveryBinding(ctx,action,cardFor,cards));
}
function captureBattlecryDiscovery(state,action,cardFor){
 const scope=runtime.observedStamp(state),expected=action.battlecryDiscoveryExpected;
 const choices=[...state.choiceHistory.values()].filter(h=>h.source===action.cardId&&h.sourceEntityId===action.entityId
  &&h.gameId===expected.context.gameId&&h.turn===expected.context.turn&&h.playerId===expected.context.playerId);
 const moves=state.entities.get(action.entityId)?.zoneTransitions??[];
 const plays=moves.flatMap(move=>move.channel==='PowerTaskList'&&move.cardId===action.cardId
  &&move.from==='HAND'&&move.to==='PLAY'?(move.causes??[]).filter(frame=>frame.type==='PLAY'
    &&frame.entityId===action.entityId&&frame.cardId===action.cardId&&frame.owner===expected.context.playerId):[]);
 return {scope,line:state.parser.lineNumber,pendingId:state.pendingChoice?.id,
  plays,choices:choices.map(h=>selection(state,h,null,cardFor,expected))};
}
function observeBattlecryDiscovery(action,before,after){
 const e=action.battlecryDiscoveryExpected,p=before.battlecryDiscoveryProof,q=after.battlecryDiscoveryProof;
 if(!p||!q||!equal(p.scope,e.context)||!equal(q.scope,e.context))return null;
 const play=q.plays.find(frame=>frame.line>p.line&&frame.line<=q.line),
  oldIds=new Set(p.choices.map(r=>r.choiceId)),
  choices=q.choices.filter(r=>!oldIds.has(r.choiceId)&&r.status!=='selection-unobserved'),
  payouts=choices.filter(r=>r.actualGainConfirmed&&r.arrivalLine>p.line&&r.arrivalLine<=q.line
   &&play&&r.frames.some(f=>f.frameId===play.frameId&&f.line===play.line));
 const choiceAwaitingSelection=choices.some(r=>r.choiceId===q.pendingId&&r.status==='choice-opened'),
  actualGainConfirmed=e.arrivals===payouts.length&&new Set(payouts.map(r=>r.arrivalEntityId)).size===payouts.length;
 return {sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,choiceAwaitingSelection,actualGainConfirmed,
  ...(play?{sourcePlayFrameId:play.frameId}:{}),
  requested:e.count,capacity:e.arrivals,choices,
  status:actualGainConfirmed?'payout-observed':choiceAwaitingSelection?'choice-opened':payouts.length?'partial-payout':'discovery-unobserved'};
}
function captureChoiceSpell(state,action,cardFor){
 const hand=_reqHandKnownSpells(),source=state.entities.get(action.entityId),
  use=hand.captureLockedDiscoveryUse(state,action,cardFor);
 const handBound=action.cardId===POTENTIAL
  ?source?.tags.ZONE==='HAND'&&typeof cardFor==='function'&&require('./quilboar-cycle').rule(source,cardFor):use.handBound;
 return {use:{...use,handBound},
  ...(action.cardId===POTENTIAL?{tier:state.heroInfo(state.myHero())?.tier}:{}),
  choices:[...(state.choiceHistory?.values()||[])].filter(h=>h.sourceEntityId===action.entityId&&h.source===action.cardId
   &&h.gameId===state.gameId&&h.turn===state.turn&&h.playerId===state.humanPlayer()?.playerId)
   .map(h=>selection(state,h,null,cardFor))};
}
function observeChoiceSpell(action,before,after){
 const potential=action.cardId===POTENTIAL,sunken=isSunkenSpells(action.cardId),
  e=potential?action.resourceGrowthExpected.quilboar:action.knownSpellPayoutExpected,
  p=before?.choiceSpellDiscoveryProof,q=after?.choiceSpellDiscoveryProof,hand=_reqHandKnownSpells();
 const result={sourceEntityId:action.entityId,sourceCardId:action.cardId,status:'source-use-unobserved',
  choiceOpeningConfirmed:false,choiceAwaitingSelection:false,actualGainConfirmed:false,selections:[]};
 if(!p?.use.context||!q||!equal(p.use.context,q.use.context)||e.sourceEntityId!==action.entityId)return result;
 const expected={...e,context:e.context??p.use.context},prior=new Set(p.use.knownChoiceIds),menu=q.use.pendingChoice,
  generated=potential?e.generated:[{kind:sunken?'discover-tavern-spell':chooseOneKind,count:e.arrivals}],
  rows=q.choices.filter(row=>!prior.has(row.choiceId)&&(!potential||row.offerTier===p.tier)&&generated.some(g=>g.kind===row.kind));
 const open=(sunken||q.use.pendingChoiceScope)&&menu?.sourceEntityId===action.entityId&&menu.source===action.cardId
  &&rows.some(row=>row.choiceId===menu.id&&row.status==='choice-opened');
 const observedMenu=rows.some(row=>row.status!=='selection-unobserved');
 if(!hand.verifyHandUse(action,expected,p.use,q.use,before,after,observedMenu?f=>f.type==='PLAY':null))return result;
 const payouts=(sunken?rows.flatMap(row=>row.arrivals.map(arrival=>({...arrival,kind:row.kind}))):
  rows.filter(row=>row.actualGainConfirmed)).filter(row=>row.arrivalLine>p.use.line&&row.arrivalLine<=q.use.line
  &&row.frames.some(f=>(sunken||f.type==='PLAY')&&f.line>p.use.line));
 const required=generated.reduce((total,g)=>total+g.count,0),actualGainConfirmed=required>0
  &&(!sunken||new Set(payouts.map(row=>row.arrivalEntityId)).size===payouts.length)
  &&generated.every(g=>payouts.filter(row=>row.kind===g.kind).length===g.count);
 return {...result,choiceOpeningConfirmed:observedMenu,choiceAwaitingSelection:!!open,actualGainConfirmed,selections:rows,
  status:actualGainConfirmed?'payout-observed':open?'choice-opened':rows.some(r=>r.selectionConfirmed)?'selection-observed'
   :rows.some(r=>r.status==='selection-sent')?'selection-sent':'source-use-observed'};
}
function capture(state,action,cardFor){
 const source=state.entities.get(action.entityId),ordinary=_reqHandKnownSpells().SPECS[action.cardId]?.kind==='discover-minion',
  sourceCardId=ordinary?action.cardId:ID,h=[...(state.choiceHistory?.values()||[])].filter(row=>row.sourceEntityId===action.entityId&&row.source===sourceCardId
  &&row.gameId===state.gameId&&row.turn===state.turn&&row.playerId===state.humanPlayer()?.playerId);
 const use=_reqHandKnownSpells().captureLockedDiscoveryUse(state,action,cardFor),
  choices=h.map(row=>selection(state,row,null,cardFor)),
  mergeCheckers=choices.some(row=>row.actualGainConfirmed&&row.currentZone!=='HAND')
   ?state.parser.lifeResourceLedger().identityFrames.filter(f=>f.cardId==='TB_BaconShop_CheckTriples'&&f.type==='POWER'
    &&f.owner===use.context?.playerId&&f.completedAtSource?.channel==='PowerTaskList'
    &&f.parents.some(p=>p.type==='PLAY'&&p.entityId===action.entityId&&p.cardId===sourceCardId&&p.owner===f.owner))
   :[];
 return {use,tier:source?.tags.ZONE==='HAND'?slots.read(source,1).value:null,choices,mergeCheckers,
  ...(ordinary?{offerEligible:ordinarySelectionEligibility(action.cardId,use.pendingChoice?.entities||[],cardFor)}:{}),
  acquisition:_reqTripleReward().captureSelectedAcquisition(state,cardFor)};
}
function verifyPayout(action,before,after,ordinary=false){
 const e=action.discoverExpected,sourceCardId=ordinary?action.cardId:ID,
  p=before[ordinary?'minionDiscoveryProof':'tripleDiscoveryProof'],q=after[ordinary?'minionDiscoveryProof':'tripleDiscoveryProof'];
 if(action.kind!=='play'||e?.sourceCardId!==sourceCardId||e.sourceEntityId!==action.entityId||!p?.use.handBound||!ordinary&&p.tier!==e.tier
   ||!equal(p.use.context,q?.use.context))return false;
 const receiptKey=ordinary?'ordinaryDiscoverReceipt':'tripleDiscoveryReceipt',
  opening={streamId:p.use.streamId,epoch:p.use.epoch,line:p.use.line},
  settled=action[receiptKey];
 // A later use can move the reward (or its golden) out of hand. The original
 // arrival remains proved for this action and this exact log window.
 if(settled?.actualGainConfirmed&&settled.sourceEntityId===action.entityId&&settled.sourceCardId===sourceCardId
  &&equal(settled.originContext,p.use.context)&&equal(settled.observation?.opening,opening)
  &&!q.use.lost&&q.use.streamId===opening.streamId&&q.use.epoch===opening.epoch&&q.use.line>=settled.observation.line)return true;
 const oldIds=new Set(p.choices.map(row=>row.choiceId)),payouts=q.choices.filter(row=>!oldIds.has(row.choiceId));
 const castCount=ordinary?e.castCount:action.guideSpellExpected?.castCount??(action.terminalCastExpected?null:1);
 const requested=castCount===null?null:castCount*(ordinary?e.discoveriesPerCast:1);
 if(!payouts.length||requested!==null&&payouts.length!==requested||payouts.some(row=>row.status!=='payout-observed'
   ||!Number.isSafeInteger(row.arrivalLine)||row.arrivalLine<=p.use.line||row.arrivalLine>q.use.line)
   ||new Set(payouts.map(row=>row.arrivalEntityId)).size!==payouts.length)return false;
 const closedPower=play=>payouts.every(row=>row.frames.some(f=>f.type==='PLAY'&&f.frameId===play.frameId&&f.line===play.line)
  &&(ordinary&&e.discoveriesPerCast>1&&!q.use.openFrameIds?.includes(play.frameId)
   ||row.frames.some(f=>f.type==='POWER'&&f.line>play.line&&!q.use.openFrameIds?.includes(f.frameId))));
 // A closed child POWER can prove a known final payout. With an unknown
 // repeat count the same PLAY must close before the last observed menu is final.
 if(castCount===null){
  const play=payouts[0].frames.find(f=>f.type==='PLAY'&&f.line>p.use.line);
  if(!play||q.use.openFrameIds?.includes(play.frameId)||!closedPower(play))return false;
 }
 if(!_reqHandKnownSpells().verifyHandUse(action,{...e,context:p.use.context},p.use,q.use,before,after,closedPower))return false;
 if(payouts.some(row=>row.currentZone!=='HAND')){
  const a=p.acquisition,b=q.acquisition,inventory=require('./activation-spell-payout'),
   handBefore=a.hand.map(inventory.handRow).sort((x,y)=>x.id-y.id),
   selectedArrivals=payouts.map(row=>({entityId:row.arrivalEntityId,cardId:row.selectedCardId,arrivalLine:row.arrivalLine})),
   mergeFrameIds=new Set(payouts.filter(row=>row.currentZone!=='HAND').flatMap(row=>{
    const play=row.frames.find(f=>f.type==='PLAY');
    return (b.generatedAcquisition.rows.find(e=>e.id===row.arrivalEntityId)?.zoneTransitions||[])
     .filter(z=>z.channel==='PowerTaskList'&&z.cardId===row.selectedCardId
      &&z.from==='HAND'&&z.to===row.currentZone&&z.line>row.arrivalLine
      &&z.causes?.some(f=>f.frameId===play.frameId))
     .flatMap(z=>z.causes.filter(f=>f.type==='POWER'&&f.cardId==='TB_BaconShop_CheckTriples').map(f=>f.frameId));
   })),
   checkers=q.mergeCheckers.filter(f=>mergeFrameIds.has(f.frameId));
  if(checkers.length!==mergeFrameIds.size)return false;
  const merged=_reqTripleReward().verifyGeneratedAcquisition({owner:p.use.context.playerId,sourceEntityId:action.entityId,sourceCardId,
    heroCardId:a.generatedAcquisition.heroCardId,handMax:a.handMax,handBefore,requested:payouts.length,arrivals:payouts.length},a,b,
    {...before,handCards:handBefore},{...after,handCards:b.hand.map(inventory.handRow)},
    {creatorIds:[action.entityId],removedEntityId:action.entityId,selectedArrivals,receiptAction:action,
     tripleCheckerFrames:checkers.length?checkers:null,
     acceptCard:row=>selectedArrivals.some(s=>s.entityId===row.id&&s.cardId===row.cardId)});
  if(!merged.confirmed)return false;
 }
 action[receiptKey]={...payouts[0],selections:payouts.map(row=>({choiceId:row.choiceId,entityId:row.arrivalEntityId,cardId:row.selectedCardId,arrivalLine:row.arrivalLine,
  ...(row.playDeathAttachmentId?{playDeathAttachmentId:row.playDeathAttachmentId}:{})})),
  ...(ordinary?{currentPrefixConfirmed:true,castCompletionConfirmed:true,choiceOpeningConfirmed:true,castCount:e.castCount,filter:e.filter,race:e.race??null,fixedTier:e.fixedTier}:{tier:e.tier}),
  originContext:p.use.context,observation:{opening,line:q.use.line},scope:'selected same-entity arrival; deployment requires fresh options'};
 return true;
}
function newDiscoveryOffer(e,p,q){
 const c=q?.pendingChoice,s=q?.pendingChoiceScope;
 return c&&s&&!p?.knownChoiceIds?.includes(c.id)&&c.complete&&!c.conflict
  &&c.gameId===e.context.gameId&&c.turn===e.context.turn&&c.playerId===e.context.playerId
  &&(c.sourcePlayerId==null||c.sourcePlayerId===e.context.playerId)&&c.sourceEntityId===e.sourceEntityId&&c.source===e.sourceCardId
  &&c.countMin===1&&c.countMax===1&&s.choiceId===c.id&&s.sourceEntityId===e.sourceEntityId&&s.sourceCardId===e.sourceCardId
  &&c.entities.length>0&&new Set(c.entities.map(row=>row.id)).size===c.entities.length?c:null;
}
function verify(action,before,after){
 if(verifyPayout(action,before,after))return true;
 if(action.tripleDiscoveryReceipt?.choiceAwaitingSelection)delete action.tripleDiscoveryReceipt;
 const e=action.discoverExpected,p=before.tripleDiscoveryProof,q=after.tripleDiscoveryProof;
 if(action.kind!=='play'||e?.sourceCardId!==ID||e.sourceEntityId!==action.entityId
  ||p?.tier!==e.tier||!p?.use.context)return false;
 const expected={...e,context:p.use.context},menu=newDiscoveryOffer(expected,p.use,q?.use);
 if(menu&&_reqHandKnownSpells().verifyHandUse(action,expected,p.use,q.use,before,after,()=>true))
  action.tripleDiscoveryReceipt={schema:'triple-discovery-result/v1',sourceEntityId:e.sourceEntityId,sourceCardId:ID,
   tier:e.tier,choiceId:menu.id,status:'confirmed-choice-opening',choiceOpeningConfirmed:true,choiceAwaitingSelection:true,
   offeredEntityIds:menu.entities.map(row=>row.id),selectionConfirmed:false,actualGainConfirmed:false};
 return false;
}
function verifyOrdinary(action,before,after){
 const e=action.discoverExpected,spec=_reqHandKnownSpells().SPECS[action.cardId],p=before.minionDiscoveryProof,q=after.minionDiscoveryProof;
 if(spec?.kind!=='discover-minion'||e?.schema!=='ordinary-minion-discover-use/v1'||action.kind!=='play'||action.target!=null
  ||e.sourceCardId!==action.cardId||e.sourceEntityId!==action.entityId||e.filter!==(spec.filter??null)||(e.race??null)!==(spec.race??null)
  ||e.fixedTier!==(spec.fixedTier??null)||e.discoveriesPerCast!==(spec.discoveriesPerCast??1))return false;
 if(verifyPayout(action,before,after,true))return true;
 const opening=!!q?.offerEligible&&!!newDiscoveryOffer(e,p?.use,q.use),
  hand=_reqHandKnownSpells(),closed=hand.verifyHandUse(action,e,p?.use,q?.use,before,after);
 if(!closed&&!(opening&&hand.verifyHandUse(action,e,p?.use,q?.use,before,after,()=>true)))return false;
 const oldIds=new Set(p.choices.map(row=>row.choiceId)),selections=q.choices.filter(row=>!oldIds.has(row.choiceId));
 action.ordinaryDiscoverReceipt={schema:'ordinary-minion-discovery-use-result/v1',sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
  status:opening?'confirmed-choice-opening':'confirmed-current-source-use',currentPrefixConfirmed:true,castCompletionConfirmed:closed,
  choiceOpeningConfirmed:opening,selectionConfirmed:selections.some(row=>row.selectionConfirmed),selections,
  castCount:e.castCount,filter:e.filter,race:e.race??null,fixedTier:e.fixedTier,actualGainConfirmed:false,trainingLabel:false,
  scope:'source use, observed menu, selection and complete reward arrival are separate stages'};
 return true;
}
module.exports={ID,isChoiceSpell,isSunkenSpells,sunkenOffer,isTavernSpellBattlecry,isBattlecryDiscover,isBattlecryDiscoverOption,selection,capture,verify,captureOrdinary:capture,verifyOrdinary,ordinarySelectionEligibility,currentTierSixOptions,currentRewardTierOptions,openingRewardGrant,openingRewardOrigin,
 handMinionChoiceScope,
 captureChoiceSpell,observeChoiceSpell,bindBattlecryCandidate,battlecryDiscoveryBinding,battlecryDiscoveryOption,battlecryDiscoveryPending,
 validateBattlecryDiscovery,captureBattlecryDiscovery,observeBattlecryDiscovery,isReefExplorer,reefOffer};
