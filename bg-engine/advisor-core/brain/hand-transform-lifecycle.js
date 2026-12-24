'use strict';
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const forms={BGS_029:{golden:false},TB_BaconUps_095:{golden:true}};
const dragonEgg={tier:6,race:'DRAGON',zones:['HAND'],durationSlot:2},
 luckyEgg={tier:7,goldenOnly:true,optionCount:3,zones:['HAND','PLAY']},
 eggs={BG34_639:{...dragonEgg,goldenOnly:false},BG34_639_G:{...dragonEgg,goldenOnly:true},
  BG34_Giant_683:luckyEgg,BG34_Giant_683_G:luckyEgg},
 battlecryEggs={BG30_104:3,BG30_104_G:4},
 greaterPortrait='BG35_MagicItem_848t',
 catalog=require('../data/card-catalog.json').records,slots=require('../data/current-script-slots'),
 current=_reqDataCurrentVisibleState();
const OLD_SOUL='BG34_231',GOLDEN_SOUL='BG34_231_G';
const SCROLL_ANOMALY='BG31_Anomaly_102',EVOLUTION_SCROLL='BG31_Anomaly_102t',EVOLUTION_MARK='BG31_Anomaly_102te';
const {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data');
const id=e=>e.id??e.entityId,isBattlecryEgg=cardId=>Object.hasOwn(battlecryEggs,cardId),
 isEgg=cardId=>Object.hasOwn(eggs,cardId)||isBattlecryEgg(cardId);
const eggZones=cardId=>isBattlecryEgg(cardId)?['PLAY']:eggs[cardId].zones;
function scrollDefinition(cardId,type,cardFor){
 const card=cardFor(cardId),fact=catalog[cardId];
 return card?.id===cardId&&card.dbfId===fact.identity.dbfId&&card.set==='Battlegrounds'&&card.type===type
  &&card.text===fact.printed.templateText?card:null;
}
function scrollGiftRule(cardFor){
 const source=scrollDefinition(SCROLL_ANOMALY,'Battleground_anomaly',cardFor),
  scroll=scrollDefinition(EVOLUTION_SCROLL,'Spell',cardFor);
 return source&&scroll&&source.tags?.BACON_EVOLUTION_CARD_ID===scroll.dbfId
  ?{dbfId:source.dbfId,requestedCount:1,rewardCardId:scroll.id}:null;
}
function scrollTavernTier(cardId,cardFor){
 const card=cardFor(cardId),fact=catalog[cardId];
 return card&&fact&&card.id===cardId&&card.dbfId===fact.identity.dbfId&&card.set==='Battlegrounds'
  &&card.type==='Battleground_spell'&&card.techLevel===fact.printed.tier&&Number.isSafeInteger(card.techLevel)
  ?card.techLevel:null;
}
const handSpellTypes=['SPELL','BATTLEGROUND_SPELL'];
function observedScrollTier(entity,printedTier){
 const live=entity.tags.TECH_LEVEL;
 return Number.isSafeInteger(live)&&live>=0&&current.currentTag(entity,'TECH_LEVEL')?live:printedTier;
}
function scrollBinding(entity,owner,cardFor){
 const original=entity?.cardId===EVOLUTION_SCROLL;
 const marks=entity?.enchantments?.filter(e=>e.cardId===EVOLUTION_MARK)??[];
 if(!original&&!marks.length)return null;
 if(entity.tags?.CONTROLLER!==owner||!current.visible(entity,{types:handSpellTypes,zones:['HAND']})
  ||!scrollDefinition(EVOLUTION_SCROLL,'Spell',cardFor)
  ||!scrollDefinition(EVOLUTION_MARK,'Enchantment',cardFor))return null;
 const printedTier=original?null:scrollTavernTier(entity.cardId,cardFor);
 const boundMarks=marks.filter(mark=>{
  const raw={id:mark.entityId,cardId:mark.cardId,tags:mark.sourceTags,tagSources:mark.tagSources,tagSnapshot:mark.tagSnapshot};
  return raw.tags?.CONTROLLER===owner&&raw.tags.ATTACHED===id(entity)
   &&current.currentTag(raw,'ATTACHED')&&current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']});
 });
 if(!original&&(printedTier==null||boundMarks.length!==1))return null;
 return {entityId:id(entity),previousCardId:entity.cardId,owner,currentTier:observedScrollTier(entity,printedTier),tierStep:1,
  attachmentEntityId:boundMarks.length===1?boundMarks[0].entityId:null,
  scope:'next-own-turn-random-tavern-spell; pool-and-cap-unobserved'};
}
function projectScroll(entity,transformation){
 return {id:id(entity),cardId:null,projectionOnly:true,resourceFamily:'tavern-spell',transformation,
  tags:{CONTROLLER:entity.tags.CONTROLLER,ZONE:'HAND',ZONE_POSITION:entity.tags.ZONE_POSITION,CARDTYPE:'BATTLEGROUND_SPELL'}};
}
function openScrollTransform(state,block,cards){
 const actor=state.entities.get(block.entityId),parent=actor?.cardId===EVOLUTION_MARK;
 if(!parent&&!(actor?.tags?.ZONE==='HAND'&&handSpellTypes.includes(actor.tags.CARDTYPE)))return null;
 const game=state.entities.get(state.parser.gameEntityId);
 if(!['TRIGGER','POWER'].includes(block.type)||block.observation?.channel!=='PowerTaskList'
  ||state.turn%2!==1||!['MAIN_READY','MAIN_START_TRIGGERS'].includes(game?.tags.STEP))return null;
 const target=parent?state.entities.get(actor.tags.ATTACHED):actor;
 if(!target)return null;
 const source=scrollBinding({...target,enchantments:state.enchantmentsOn(target.id)},state.humanPlayer()?.playerId,
  cardId=>cards.getCard(cardId,false));
 if(!source||(parent&&source.attachmentEntityId!==actor.id))return null;
 return {...source,gameId:state.gameId,turn:state.turn,frameId:block.frameId,streamId:block.streamId,epoch:block.epoch,
  sourceEntityId:actor.id,startLine:block.observation.line};
}
function scrollTransformReceipt(state,origin,block,cards){
 const entity=state.entities.get(origin.entityId),snapshot=entity?.tagSnapshot;
 if(!block.completed||block.channel!=='PowerTaskList'||origin.streamId!==block.streamId||origin.epoch!==block.epoch
  ||origin.gameId!==state.gameId||origin.turn!==state.turn||entity?.tags.CONTROLLER!==origin.owner
  ||snapshot?.previousCardId!==origin.previousCardId||snapshot.line<=origin.startLine||snapshot.line>block.completedAtSource.line
  ||!current.visible(entity,{types:handSpellTypes,zones:['HAND']}))return null;
 const printedTier=scrollTavernTier(entity.cardId,cardId=>cards.getCard(cardId,false));
 if(printedTier==null)return null;
 const nextTier=observedScrollTier(entity,printedTier);
 const tierStep=origin.currentTier==null?null:nextTier-origin.currentTier;
 return {type:'scrollEvolution',schema:'scroll-evolution/v1',...origin,cardId:entity.cardId,nextTier,
  status:tierStep===1?'one-tier-transform-observed':tierStep==null?'transform-observed-initial-tier-unknown':'transform-observed-tier-step-unresolved',
  observedTierStep:tierStep,cost:current.currentTag(entity,'COST')?entity.tags.COST??null:null,endLine:snapshot.line,trainingLabel:false};
}
function oldSoulRule(cards){
 const normal=cards.getCard(OLD_SOUL,false),golden=cards.getCard(GOLDEN_SOUL,false);
 const fixed=(card,id)=>card?.id===id&&card.dbfId===catalog[id].identity.dbfId&&card.type==='Minion'
  &&card.set==='Battlegrounds'&&card.text===catalog[id].printed.templateText;
 if(fixed(normal,OLD_SOUL)&&fixed(golden,GOLDEN_SOUL)&&normal.battlegroundsPremiumDbfId===golden.dbfId
  &&golden.battlegroundsNormalDbfId===normal.dbfId&&normal.scriptNums?.[1]===15&&golden.scriptNums?.[1]===15)
  return {normal,golden};
 return null;
}
function eggDefinition(cardId,cardFor){
 if(!isEgg(cardId))return null;
 const c=cardFor(cardId);
 if(c?.id!==cardId||c.set!=='Battlegrounds'||c.type!=='Minion')return null;
 return eggRule(cardId,c.dbfId,c.text,c.scriptNums);
}
function eggRule(cardId,dbfId,text,scriptNums){
 if(isBattlecryEgg(cardId)){
  const f=seasonCardData(SEASON_15_BUILD).catalog.records[cardId];
  if(dbfId!==f.identity.dbfId||text!==f.printed.templateText)return null;
  return {tier:battlecryEggs[cardId],zones:eggZones(cardId),goldenOnly:true,dbfId,trigger:'battlecry'};
 }
 const rule=eggs[cardId],f=catalog[cardId];
 return rule&&dbfId===f.identity.dbfId&&text===f.printed.templateText
  &&scriptNums?.[0]===2&&(!rule.durationSlot||scriptNums[rule.durationSlot-1]===2)
  ?{...rule,dbfId,baseDuration:2}:null;
}
function eggIncubation(entity,ctx,cardFor){
 const rule=eggDefinition(entity.cardId,cardFor),t=entity.tags;
 if(!rule||rule.trigger==='battlecry'||t?.CONTROLLER!==ctx.playerId||!current.visible(entity,{types:['MINION'],zones:rule.zones}))return null;
 const slot=slots.read(entity,1),duration=rule.durationSlot?slots.read(entity,rule.durationSlot).value:null;
 const portrait=entity.cardId==='BG34_639_G'&&t.CREATOR_DBID===catalog[greaterPortrait].identity.dbfId
  &&Number.isSafeInteger(t.CREATOR)&&t.CREATOR>0&&current.currentTag(entity,'CREATOR_DBID')&&current.currentTag(entity,'CREATOR');
 const {zones,durationSlot,...outcome}=rule;
 return {...outcome,entityId:id(entity),sourceCardId:entity.cardId,remaining:slot.value,remainingBasis:slot.basis,
  observedDuration:duration,printedDuration:portrait?1:rule.baseDuration,
  ...(portrait?{portraitSourceId:t.CREATOR,portraitCardId:greaterPortrait}:{})};
}
function projectEgg(entity,ctx,cardFor){
 const before=entity.eggIncubation??eggIncubation(entity,ctx,cardFor);
 if(!before)return entity;
 const remaining=before.remaining==null?null:Math.max(0,before.remaining-1);
 return {...entity,...(remaining===0?{projectionOnly:true}:{}),eggIncubation:{...before,remaining,
  remainingBasis:remaining==null?'unobserved':'conditional-next-own-turn',
  status:remaining==null?'countdown-unobserved':remaining>0?'incubating':'choice-unobserved'}};
}
function binding(e,ctx){
 if(forms[e.cardId])return {...forms[e.cardId],basis:'current-shifter-card'};
 for(const a of e.enchantments||[]){
  if(!['BGS_029e','TB_BaconUps_095e'].includes(a.cardId))continue;
  const raw={id:a.entityId,cardId:a.cardId,tags:a.sourceTags,tagSnapshot:a.tagSnapshot,tagSources:a.tagSources},t=raw.tags;
  if(!_reqDataCurrentVisibleState().visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})
   ||t.ATTACHED!==(e.id??e.entityId)||t.CONTROLLER!==ctx.playerId||![57742,60233].includes(t.CREATOR_DBID)
   ||!['ATTACHED','CREATOR_DBID'].every(k=>_reqDataCurrentVisibleState().currentTag(raw,k)))continue;
  return {golden:t.CREATOR_DBID===60233,basis:'current-attached-shifter-origin',attachmentEntityId:a.entityId};
 }
 return null;
}
function nextTurn(ctx,{cards=null}={}){
 const pending=[];
 const cardFor=cardId=>cards?.getCard?.(cardId,false);
 const hand=(ctx.hand||[]).map(e=>{
  if(Object.hasOwn(eggs,e.cardId))return projectEgg(e,ctx,cardFor);
  if(e.cardId===current.LOCKED_CHEST){
   const chest=require('./spend-chest'),owned=chest.currentChest(e,ctx,cardFor);
   if(!owned)return e;
   if(owned.remaining>1)return chest.updateChest(e,owned.remaining-1);
   const transformation={entityId:id(e),previousCardId:e.cardId,goldenOnly:true,
    scope:'next-own-turn-typed-golden-minion-in-existing-hand-slot'};
   pending.push(transformation);
   return {id:id(e),cardId:null,projectionOnly:true,resourceFamily:'minion',transformation,
    tags:{CONTROLLER:ctx.playerId,ZONE:'HAND',ZONE_POSITION:e.tags.ZONE_POSITION,CARDTYPE:'MINION',PREMIUM:1}};
  }
  const scroll=scrollBinding(e,ctx.playerId,cardFor);
  if(scroll){pending.push(scroll);return projectScroll(e,scroll);}
  const form=binding(e,ctx);if(!form)return e;
  const entityId=e.id??e.entityId,retained={enchantments:structuredClone(e.enchantments??null),
   statLifetimes:structuredClone(e.ruleDerivedStatLifetimes??[]),keywordLifetimes:structuredClone(e.ruleDerivedKeywordLifetimes??[])},
   transformation={entityId,previousCardId:e.cardId,goldenOnly:form.golden,retained,basis:form.basis,
    scope:'next-own-turn-random-minion; identity-and-base-stats-unobserved'};
  pending.push(transformation);
  return {id:entityId,cardId:null,projectionOnly:true,resourceFamily:'minion',generated:!!e.generated,
   transformation,enchantments:retained.enchantments,tags:{CONTROLLER:e.tags.CONTROLLER,ZONE:'HAND',CARDTYPE:'MINION',
    ZONE_POSITION:e.tags.ZONE_POSITION,...(form.golden?{PREMIUM:1}:{})}};
 });
 return pending.length||hand.some((e,i)=>e!==ctx.hand[i])?
  {...ctx,hand,...(pending.length?{flags:{...ctx.flags,pendingHandTransformations:pending}}:{})}:ctx;
}

function recordEggChange(entity,to,source,turn){
 const {CONTROLLER:owner,ZONE:zone,CARDTYPE:type}=entity.tags;
 if(isEgg(entity.cardId)&&owner>0&&type==='MINION'&&eggZones(entity.cardId).includes(zone))
  entity.eggChange={from:entity.cardId,to,owner,zone,line:source.line,turn};
}
function eligibleResult(cardId,rule,cardFor){
 const records=rule.trigger==='battlecry'?seasonCardData(SEASON_15_BUILD).catalog.records:catalog;
 const f=records[cardId],c=cardFor(cardId);
 if(rule.trigger==='battlecry'&&f?.availability.channels.duosExclusive)return false;
 return f?.printed.tier===rule.tier&&(!rule.race||f.printed.races?.some(race=>race===rule.race||race==='ALL'))
  &&(f.printed.rawTags.PREMIUM===1)===rule.goldenOnly
  &&c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds';
}
function observeEggChoice(state,choice,cardFor){
 const rule=eggDefinition(choice?.source,cardFor);
 if(!rule||choice.countsObserved!==true||!Number.isSafeInteger(choice.offerLine))return null;
 const choices=require('../bg-choice'),scope=choices.ownedRecruitChoiceScope(state,choice),
  shell=state.entities.get(choice.sourceEntityId);
 if(!scope||!shell||shell.tags.CONTROLLER!==scope.playerId)return null;
 const battlecry=rule.trigger==='battlecry';
 if(battlecry&&(state.parser.clientBuild!==SEASON_15_BUILD||state.parser.gameType!=='GT_BATTLEGROUNDS'
  ||!shell.zoneTransitions?.some(z=>z.from==='HAND'&&z.to==='PLAY'&&!z.initial&&z.cardId===choice.source
   &&z.channel==='PowerTaskList'&&z.line<choice.offerLine&&z.causes?.some(frame=>frame.type==='PLAY'
    &&frame.channel==='PowerTaskList'&&frame.entityId===shell.id&&frame.cardId===choice.source&&frame.owner===scope.playerId))))return null;
 const change=shell.eggChange,sameEgg=shell.cardId===choice.source,
  release=sameEgg&&shell.zoneTransitions?.find(z=>rule.zones.includes(z.from)&&!rule.zones.includes(z.to)
   &&z.cardId===choice.source&&z.line>choice.offerLine&&z.channel==='PowerTaskList');
 const sourceZone=sameEgg?(release?.from??shell.tags.ZONE)
   :change?.from===choice.source&&change.to===shell.cardId&&change.owner===scope.playerId
    &&change.turn===scope.turn&&change.line>choice.offerLine?change.zone:null;
 if(!rule.zones.includes(sourceZone)||battlecry&&sameEgg&&!release
  &&!current.visible(shell,{types:['MINION'],zones:rule.zones}))return null;
 const offer=choices.captureChoiceOffer(state,cardFor,choice);
 if((rule.optionCount&&offer.entities.length!==rule.optionCount)
  ||new Set(offer.entities.map(row=>row.id)).size!==offer.entities.length
  ||!offer.entities.every(row=>eligibleResult(row.cardId,rule,cardFor)))return null;
 const stages=require('./scout-choice-chain').selectionStages(choice,shell.id,scope.gameId,scope.turn,scope.playerId),
  selected=stages.sent&&stages.authoritative&&stages.sentIds.length===1&&stages.authIds.length===1
   &&offer.entities.find(row=>row.id===stages.authIds[0]);
 let transformed=null;
 if(selected&&!sameEgg&&selected.cardId===shell.cardId&&current.visible(shell,{types:['MINION'],zones:[sourceZone]}))
  transformed={mode:sourceZone==='HAND'?'same-hand-entity':'same-board-entity',entityId:shell.id,cardId:shell.cardId,line:change.line};
 if(selected&&release){
  const arrival=z=>z.to===sourceZone&&z.line>release.line&&z.channel==='PowerTaskList';
  const replacements=[...state.entities.values()].filter(e=>e.id!==shell.id&&e.cardId===selected.cardId
   &&e.tags.CONTROLLER===scope.playerId&&e.tags.CREATOR===shell.id&&e.tags.CREATOR_DBID===rule.dbfId
   &&current.visible(e,{types:['MINION'],zones:[sourceZone]})&&e.zoneTransitions?.some(arrival));
  if(replacements.length===1){const e=replacements[0];
   transformed={mode:'source-linked-replacement',entityId:e.id,cardId:e.cardId,line:e.zoneTransitions.find(arrival).line};}
 }
 return {type:'eggHatch',schema:'egg-hatch/v1',gameId:scope.gameId,turn:scope.turn,owner:scope.playerId,
  choiceId:scope.choiceId,sourceEntityId:shell.id,sourceCardId:choice.source,
  sourceZone,restriction:{tier:rule.tier,...(rule.race?{race:rule.race}:{}),goldenOnly:rule.goldenOnly},offer:offer.entities,
  status:transformed?'transformation-observed':selected?'selection-observed':'choice-opened',
  ...(selected?{selected}:{}),...(transformed?{transformed}:{}),
  ...(battlecry?{actualGainConfirmed:!!transformed}:{}),trainingLabel:false};
}
module.exports={nextTurn,binding,isEgg,isBattlecryEgg,eggRule,eggIncubation,recordEggChange,observeEggChoice,OLD_SOUL,GOLDEN_SOUL,oldSoulRule,
 SCROLL_ANOMALY,EVOLUTION_SCROLL,EVOLUTION_MARK,scrollGiftRule,openScrollTransform,scrollTransformReceipt};
