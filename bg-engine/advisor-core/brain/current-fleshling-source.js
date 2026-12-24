'use strict';
const _reqPlanningState = () => require('./planning-state');
const _reqMinionCopy = () => require('./minion-copy');
const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 TEXT='在你的回合结束时，使你最左边的随从获得+{0}/+{1}。（在本局对战中你每弃掉一张牌都会提升！）',
 defs={BG36_114:{dbf:133100,base:2},BG36_114_G:{dbf:133101,base:4}},
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 selected=cards=>cards?.cardsSource?.immutable===true&&cards.cardsSource.sha256===SOURCE;
function applicable(source,cards){return !!defs[source?.cardId]&&selected(cards);}
function definitionMatches(cardId,c){const d=defs[cardId];return !!d&&c?.id===cardId&&c.dbfId===d.dbf&&c.type==='Minion'&&c.set==='Battlegrounds'&&plain(c.text)===TEXT
 &&[d.base,d.base,null,null,null,null].every((v,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===v
  &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===v));}
function creationParameters(cardId,discardCount){
 const d=defs[cardId];if(!d)return null;
 // The live history adds the original bonus again for each discard:
 // normal 2/2 → 4/4 after one, golden 12/12 → 16/16 after the third.
 const known=integer(discardCount),amount=known?d.base*(1+discardCount):null;
 return {schemaVersion:1,status:known?'known':'unknown',cardId,discardCount:known?discardCount:null,
  pair:[amount,amount],scope:'new-original-fleshling-end-turn-parameters; no body-stat growth or observed client slots'};
}
function knownCreationParameters(source,zone){
 const marker=source?.currentFleshlingCreationParameters;
 if(!_reqPlanningState().isGeneratedProjection(source)||source.tags?.CARDTYPE!=='MINION'||source.tags.ZONE!==zone
  ||marker?.schemaVersion!==1||marker.status!=='known'||marker.cardId!==source.cardId||!integer(marker.discardCount))return null;
 const creation=creationParameters(source.cardId,marker.discardCount);
 return creation&&marker.scope===creation.scope&&Array.isArray(marker.pair)&&marker.pair.length===2
  &&marker.pair.every((value,index)=>value===creation.pair[index]&&value===source.tags['TAG_SCRIPT_DATA_NUM_'+(index+1)])?marker:null;
}
function inspect(source,{cards,board,playerId,projectedOrder=false}={}){
 const observed=current.visible(source),knownCreation=!observed&&knownCreationParameters(source,'PLAY'),
  copied=e=>_reqMinionCopy().historyCopySource(e,playerId),knownCopy=!observed&&copied(source);
 if(!applicable(source,cards)||!observed&&!knownCreation&&!knownCopy||!definitionMatches(source.cardId,cards.getCard(source.cardId,false))||!integer(playerId)||!playerId
  ||!Array.isArray(board)||!board.length||board.length>7||!board.includes(source)||new Set(board.map(id)).size!==board.length
  ||new Set(board.map(e=>e.tags?.ZONE_POSITION)).size!==board.length)return null;
 for(const [i,e]of board.entries()){
  const t=e.tags||{};
  if(!(current.visible(e)||_reqPlanningState().isGeneratedProjection(e)||copied(e))||t.CONTROLLER!==playerId||!integer(t.ZONE_POSITION)||!t.ZONE_POSITION||!projectedOrder&&t.ZONE_POSITION!==i+1
   ||!['ATK','HEALTH'].every(k=>integer(t[k]))||!integer(t.DAMAGE??0)||t.HEALTH-(t.DAMAGE??0)<=0
   ||['ZONE_POSITION','ATK','HEALTH','DAMAGE'].some(k=>!current.currentTag(e,k))||activity.read(e,'DORMANT').value!==false)return null;
 }
 const pair=[source.tags.TAG_SCRIPT_DATA_NUM_1,source.tags.TAG_SCRIPT_DATA_NUM_2];
 if(activity.read(source,'SILENCED').value!==false||pair.some(v=>!integer(v))
  ||[1,2].some(n=>!current.currentTag(source,'TAG_SCRIPT_DATA_NUM_'+n)
   ||Object.hasOwn(source,'scriptDataNum'+n)&&source['scriptDataNum'+n]!==pair[n-1]))return null;
 const render=TEXT.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 if(source.tags.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||![TEXT,render].includes(plain(source.tags.CARDTEXT)))
  ||source.cardText!=null&&![TEXT,render].includes(plain(source.cardText)))return null;
 const target=board[0];if(![target.tags.ATK+pair[0],target.tags.HEALTH+pair[1]].every(integer))return null;
 const step=defs[source.cardId].base;
 return {entityId:id(source),cardId:source.cardId,attack:pair[0],health:pair[1],targetId:id(target),incrementAttack:step,incrementHealth:step,
  scope:observed?'current-fleshling-conditional-end-turn; observed pair before history; physical input/live/SDK end-turn separate'
   :knownCopy?'current-fleshling-conditional-end-turn; bound current full-copy parameters; no raw visibility or input authority'
   :'current-fleshling-conditional-end-turn; known generated creation parameters; no raw visibility or input authority'};
}
function repeatCount({cards,board,playerId}){
 let count=1;
 for(const e of board.filter(e=>['BG26_ICC_901','BG26_ICC_901_G'].includes(e.cardId))){
  const silenced=activity.read(e,'SILENCED').value,dormant=activity.read(e,'DORMANT').value,t=e.tags||{},c=cards.getCard(e.cardId,false),
   f=require('../data/card-catalog.json').records[e.cardId],gold=e.cardId==='BG26_ICC_901_G',text=`你的回合结束效果会触发${gold?'三':'两'}次。`;
  if(silenced===null||dormant===null||!current.visible(e)||t.CONTROLLER!==playerId
   ||['CONTROLLER','ZONE','CARDTYPE'].some(k=>!current.currentTag(e,k)))return null;
  if(silenced||dormant)continue;
  if(c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==text
   ||t.CARDTEXT!=null&&(!current.currentTag(e,'CARDTEXT')||plain(t.CARDTEXT)!==text)||e.cardText!=null&&plain(e.cardText)!==text)return null;
  count=Math.max(count,gold?3:2);
 }return count;
}
function advanceDiscard(source){
 const step=defs[source.cardId].base,pair=[1,2].map(n=>source.tags['TAG_SCRIPT_DATA_NUM_'+n]+step);
 const render=TEXT.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1])),tags={...source.tags,TAG_SCRIPT_DATA_NUM_1:pair[0],TAG_SCRIPT_DATA_NUM_2:pair[1]};
 if(tags.CARDTEXT!=null&&plain(tags.CARDTEXT)!==TEXT)tags.CARDTEXT=render;
 const creation=knownCreationParameters(source,source.tags.ZONE);
 return _reqMinionCopy().advanceCopiedParameters(source,{...source,tags,scriptDataNum1:pair[0],scriptDataNum2:pair[1],
  ...(creation?{currentFleshlingCreationParameters:creationParameters(source.cardId,
   creation.discardCount+1)}:{}),
  ...(source.cardText!=null&&plain(source.cardText)!==TEXT?{cardText:render}:{})},
  {1:pair[0],2:pair[1]},{type:'known-discard-parameter-increment',
   before:[source.tags.TAG_SCRIPT_DATA_NUM_1,source.tags.TAG_SCRIPT_DATA_NUM_2],after:pair.slice()});
}
function advanceHand(source,{cards,playerId}={}){
 if(!applicable(source,cards)||!definitionMatches(source.cardId,cards.getCard(source.cardId,false))
  ||!integer(playerId)||!playerId||source.tags?.CONTROLLER!==playerId||source.tags.CARDTYPE!=='MINION'||source.tags.ZONE!=='HAND'
  ||!current.visible(source,{zones:['HAND']})&&!knownCreationParameters(source,'HAND')&&!_reqMinionCopy().historyCopySource(source,playerId))return null;
 const pair=[source.tags.TAG_SCRIPT_DATA_NUM_1,source.tags.TAG_SCRIPT_DATA_NUM_2];
 if(pair.some(value=>!integer(value))||[1,2].some(n=>!current.currentTag(source,'TAG_SCRIPT_DATA_NUM_'+n)
  ||Object.hasOwn(source,'scriptDataNum'+n)&&source['scriptDataNum'+n]!==pair[n-1]))return null;
 const render=TEXT.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 if(source.tags.CARDTEXT!=null&&(!current.currentTag(source,'CARDTEXT')||![TEXT,render].includes(plain(source.tags.CARDTEXT)))
  ||source.cardText!=null&&![TEXT,render].includes(plain(source.cardText)))return null;
 return advanceDiscard(source);
}
function projectObservedAttachment(target,binding,cards,node){
 // The normal source's closed client window creates this stat marker. Its
 // amount is already in the body; the marker must not apply the stats twice.
 // Golden-source attachment identity/merging still needs its own observation.
 const c=cards.getCard('BG36_114e',false);
 if(binding.cardId!=='BG36_114'||!Array.isArray(target.enchantments)
  ||c?.dbfId!==134724||c.type!=='Enchantment'||c.set!=='Battlegrounds'||plain(c.text)!=='+{0}/+{1}。')return target;
 return {...target,enchantments:[...target.enchantments,{
  entityId:_reqPlanningState().projectedEntityId(node,`end-stat:${binding.entityId}:${target.id}:${target.enchantments.length}`),
  cardId:'BG36_114e',originEntityId:binding.entityId,attack:binding.attack,health:binding.health,projectionOnly:true}]};
}
module.exports={applicable,definitionMatches,creationParameters,knownCreationParameters,inspect,advanceDiscard,advanceHand,repeatCount,projectObservedAttachment,TEXT};
