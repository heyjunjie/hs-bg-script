'use strict';
// Current self-growth axes shared by their original spawn, strip and event
// hooks. A golden source already carries its complete current pair.
const literalPairs=Object.freeze({BG32_HERO_001_Buddy:[1,1],BG32_HERO_001_Buddy_G:[2,2]}),
 painPromoters=new Set(['BG37_007','BG37_007_G']),
 ids=new Set(['BG35_921','BG35_921_G','BG35_342','BG35_342_G','BG36_524','BG36_524_G','BG36_360t6','BG36_360_Gt6','BG34_110','BG34_110_G','BG26_537','BG26_537_G',...painPromoters,...Object.keys(literalPairs)]),
 catalog=require('./card-catalog.json').records,slots=require('./current-script-slots'),
 season15=()=>require('./season-card-data').seasonCardData(260747),
 fact=cardId=>painPromoters.has(cardId)?season15().catalog.records[cardId]:catalog[cardId];
function textMatches(cardId,text,attack,health){
 const template=fact(cardId).printed.templateText,plain=t=>String(t??'').replace(/<[^>]*>|\s/g,'');
 return text==null||[template,template.replace('{0}',String(attack)).replace('{1}',String(health))]
  .some(t=>plain(t)===plain(text));
}
function definitionMatches(cardId,card){
 const f=fact(cardId);
 return ids.has(cardId)&&card?.id===cardId&&card.dbfId===f.identity.dbfId&&card.set==='Battlegrounds'
  &&card.type==='Minion'&&card.text===f.printed.templateText
  &&(card.tags?.CARDTEXT==null||card.tags.CARDTEXT===f.printed.templateText)
  &&f.printed.scriptSlots.every((value,i)=>(card.scriptNums?.[i]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===value
   &&(card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||card.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===value));
}
function parameters(cardId,values,literal=null){
 if(!ids.has(cardId)||!Array.isArray(values))return null;
 const literalPair=literalPairs[cardId];
 if(literalPair)return (values.length===2?values.every((value,i)=>value===literalPair[i])
  :values.length===6&&values.every(value=>value==null||value===0))
  &&textMatches(cardId,literal,...literalPair)?literalPair.slice():null;
 const pair=values.slice(0,2);
 return pair.length===2&&pair.every(n=>Number.isSafeInteger(n)&&n>=0)&&values.slice(2).every(n=>n==null||n===0)
  &&textMatches(cardId,literal,...pair)?pair:null;
}
function currentPair(unit,cardForOrCards){
 if(!ids.has(unit?.cardId))return null;
 const cardFor=typeof cardForOrCards==='function'?cardForOrCards:id=>cardForOrCards?.getCard?.(id,false);
 if(!definitionMatches(unit.cardId,cardFor(unit.cardId)))return null;
 const literalPair=literalPairs[unit.cardId],raw=unit.tagSnapshot!=null||(literalPair?[1,2,3,4,5,6]:[1,2]).some(n=>Object.hasOwn(unit.tags||{},'TAG_SCRIPT_DATA_NUM_'+n));
 if(raw&&!slots.unused(unit,literalPair?1:3))return null;
 const values=Array.from({length:6},(_,i)=>raw?slots.read(unit,i+1).value:unit['scriptDataNum'+(i+1)]??null),
  pair=parameters(unit.cardId,values,unit.tags?.CARDTEXT);
 return pair&&textMatches(unit.cardId,unit.cardText,...pair)?pair:null;
}
const originalHandCounters=Object.freeze(Object.fromEntries([
 ['BG35_342','DeathrattlesTriggeredThisGame'],['BG36_524','GoldenMinionsPlayedThisGame'],
 ['BG34_110','TavernSpellsCastThisGame'],['BG26_537','FrostlingBonus'],
 ['BG32_HERO_001_Buddy','GoldSpentThisGame'],['BG37_007','HeroDamageTakenThisGame']
 ].flatMap(([id,key])=>[[id,key],[id+'_G',key]]).concat([
 ['BG36_360t6','BattlecriesTriggeredThisGame'],['BG36_360_Gt6','BattlecriesTriggeredThisGame']])));
function handCounterKey(cardId){return originalHandCounters[cardId]??null;}
function historySteps(cardId,absoluteCount){
 if(!Number.isSafeInteger(absoluteCount)||absoluteCount<0)return null;
 return literalPairs[cardId]?Math.floor(absoluteCount/3):absoluteCount;
}
function creationParameters(cardId,cardForOrCards){
 if(!handCounterKey(cardId))return null;
 const cardFor=typeof cardForOrCards==='function'?cardForOrCards:id=>cardForOrCards?.getCard?.(id,false),card=cardFor(cardId);
 if(!definitionMatches(cardId,card))return null;
 const scriptSlots=[...fact(cardId).printed.scriptSlots];
 const sourceSha256=painPromoters.has(cardId)?season15().catalog.sources['hsjson-260747'].sha256
  :'7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299';
 return {schema:'current-history-self-scaling-creation/v1',status:'bound',cardId,dbfId:card.dbfId,
  pair:literalPairs[cardId]?.slice()??scriptSlots.slice(0,2),scriptSlots,sourceSha256,
  scope:'new-original-hand-definition-parameters'};
}
function boundLayer(entity,{includeStripped=false}={}){
 const layer=entity?.currentHistorySelfScalingLayer,integer=n=>Number.isSafeInteger(n)&&n>=0,
  stripped=new Set(layer?.strippedAxes||[]);
 if(layer?.schema!=='current-history-self-scaling-layer/v1'||layer.status!=='bound'
  ||!includeStripped&&layer.applied!==true||layer.entityId!==(entity.id??entity.entityId)||layer.cardId!==entity.cardId
  ||handCounterKey(entity.cardId)!==layer.globalKey||!integer(layer.count)||!parameters(entity.cardId,layer.pair)
  ||layer.attack!==(stripped.has('attack')?0:layer.pair[0]*historySteps(entity.cardId,layer.count))
  ||layer.health!==(stripped.has('health')?0:layer.pair[1]*historySteps(entity.cardId,layer.count)))return null;
 return layer;
}
const observedHandMarkers=Object.freeze({
 BG35_342:'BG35_342e',BG35_342_G:'BG35_342e',BG36_524:'BG36_524e',
 BG37_007:'BG37_007e',BG37_007_G:'BG37_007e',
});
function observedAppliedLayer(entity,owner,count,cardForOrCards,{zone='HAND',controller=owner}={}){
 const cardId=entity?.cardId,entityId=entity?.id??entity?.entityId;
 const markerId=observedHandMarkers[cardId];
 if(!markerId||!Number.isSafeInteger(count)||count<=0)return null;
 const current=require('./current-visible-state'),activity=require('./current-activity');
 if(!current.visible(entity,{zones:[zone]})||entity.tags.CONTROLLER!==controller
  ||activity.read(entity,'SILENCED').value!==false||activity.read(entity,'DORMANT').value!==false)return null;
 const pair=currentPair(entity,cardForOrCards);
 if(!pair)return null;
 const markers=(entity.enchantments??[]).filter(e=>e.cardId===markerId);
 if(markers.length!==1)return null;
 const mark=markers[0],tags=mark.sourceTags,
  source={...mark,tags};
 if(!current.visible(source,{types:['ENCHANTMENT'],zones:['PLAY']})||tags.CONTROLLER!==owner
  ||tags.ATTACHED!==entityId||tags.CREATOR!==entityId||tags.CREATOR_DBID!==fact(cardId).identity.dbfId
  ||!['ATTACHED','CREATOR','CREATOR_DBID'].every(tag=>current.currentTag(source,tag)))return null;
 return {schema:'current-history-self-scaling-layer/v1',status:'bound',applied:true,cardId,entityId,owner,
  globalKey:handCounterKey(cardId),count,pair,attack:pair[0]*count,health:pair[1]*count,
  basis:zone==='HAND'?'observed-own-hand-history-enchantment':'observed-own-active-history-enchantment',enchantmentEntityId:mark.entityId};
}
function generatedSource(entity,owner,cardForOrCards){
 if(!require('./projection-identity').isGeneratedProjection(entity)||entity.tags?.CONTROLLER!==owner
  ||entity.tags.CARDTYPE!=='MINION'||!['HAND','PLAY'].includes(entity.tags.ZONE))return null;
 const layer=boundLayer(entity),creation=entity.currentHistorySelfScalingCreationParameters,
  original=creationParameters(entity.cardId,cardForOrCards),pair=currentPair(entity,cardForOrCards);
 if(!layer||layer.owner!==owner||layer.strippedAxes?.length||!original||!pair
  ||pair.some((value,i)=>value!==layer.pair[i]||value!==original.pair[i]))return null;
 const fixedOriginal=require('node:util').isDeepStrictEqual(creation,original),
  fixedGolden=creation?.schemaVersion===1&&creation.status==='known'&&creation.cardId===entity.cardId
   &&creation.globalKey===layer.globalKey&&Number.isSafeInteger(creation.count)&&creation.count>=0&&creation.count<=layer.count
   &&creation.scope==='fixed-original-golden-creation-parameters; predicted own history layer, not observed client slots'
   &&fact(entity.cardId).identity.form==='golden'
   &&Array.isArray(creation.pair)&&creation.pair.length===2&&creation.pair.every((value,i)=>value===pair[i]);
 return fixedOriginal||fixedGolden?layer:null;
}
function recordLayerApplication(entity,{owner,count,pair,attack,health,applyAttackAuras,applyHealthAuras}){
 const layer=boundLayer(entity,{includeStripped:true});if(!layer)return null;
 const stripped=new Set(layer.strippedAxes||[]),axes=[...(applyAttackAuras?['attack']:[]),...(applyHealthAuras?['health']:[])];
 if(!axes.some(axis=>stripped.has(axis)))return null;
 const confirmed=layer.owner===owner&&layer.count===count&&Array.isArray(pair)&&pair.every((value,i)=>value===layer.pair[i])
  &&axes.every(axis=>stripped.has(axis))&&attack===(applyAttackAuras?pair[0]*historySteps(entity.cardId,count):0)
  &&health===(applyHealthAuras?pair[1]*historySteps(entity.cardId,count):0);
 if(!confirmed)return {...layer,status:'unknown',reason:'executed-history-self-reapplication-unconfirmed'};
 for(const axis of axes)stripped.delete(axis);
 return {...layer,attack:layer.attack+attack,health:layer.health+health,strippedAxes:[...stripped],applied:stripped.size<2,
  lastEvent:{type:'native-self-history-layer-reapplied',globalKey:layer.globalKey,count,attack,health}};
}
function recordExecutedIncrement(entity,{globalKey,owner,oldCount,newCount,pair,attack,health,eventType}){
 const layer=entity?.currentHistorySelfScalingLayer;
 if(layer?.schema!=='current-history-self-scaling-layer/v1'||layer.status!=='bound'||layer.applied!==true)return null;
 const integer=n=>Number.isSafeInteger(n)&&n>=0,
  confirmed=layer.entityId===(entity.id??entity.entityId)&&layer.cardId===entity.cardId&&layer.owner===owner
   &&layer.globalKey===globalKey&&handCounterKey(entity.cardId)===globalKey&&layer.count===oldCount
   &&[oldCount,newCount,attack,health,layer.attack,layer.health].every(integer)&&newCount>=oldCount
   &&Array.isArray(pair)&&pair.length===2&&pair.every((value,i)=>integer(value)&&value===layer.pair?.[i])
   &&attack===(historySteps(entity.cardId,newCount)-historySteps(entity.cardId,oldCount))*pair[0]
   &&health===(historySteps(entity.cardId,newCount)-historySteps(entity.cardId,oldCount))*pair[1];
 return confirmed?{...layer,count:newCount,attack:layer.attack+attack,health:layer.health+health,
  lastEvent:{type:eventType,globalKey,oldValue:oldCount,newValue:newCount,attack,health}}
  :{...layer,status:'unknown',reason:'executed-history-self-increment-unconfirmed'};
}
module.exports={definitionMatches,parameters,currentPair,handCounterKey,historySteps,creationParameters,recordExecutedIncrement,boundLayer,observedAppliedLayer,recordLayerApplication,generatedSource,painPromoters};


