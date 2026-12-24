'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 ID='frozen-current-deity-events/v1',installed=new WeakMap(),combinations={
 '1.1.755/3.0.211':{aphlass:'5a732f83ae9d5e3d745f00ca836a9e964ebc4c8cb9adf89c7ffa60037377a360',converter:'9a00e6b14fae50126fb6e388ee1b4f7c5db10e95cd605de6eb3b81381ab15166',deity:'04cc1caeee3dea7e9e0264fbb2083f2b2e874e4c36df57cb4461ffbd87d70a60'},
 '1.1.773/3.0.218':{aphlass:'5a732f83ae9d5e3d745f00ca836a9e964ebc4c8cb9adf89c7ffa60037377a360',converter:'d4b033fb72e3ce31e32a48adcbea90ec54939f527f0acf5234a265660b74bb7e',deity:'ed7031ef072b8b112248fafd895f0ad897e81a6c421e7b255f8842c88c911082'}},
 integer=n=>Number.isSafeInteger(n)&&n>=0,
 texts={aphlass:'每当你弃掉一张牌，使你的<b>神明</b>获得+{0}/+{1}并提升此效果。',converter:'<b>亡语：</b>使你的<b>神明</b>获得+{0}/+{1}。<i>（在本局对战中你每施放一个酒馆法术都会提升！）</i>'},
 defs={BGFYM_005:{dbf:130620,base:[2,1],kind:'aphlass'},BGFYM_005_G:{dbf:130621,base:[4,2],kind:'aphlass'},
  BG36_318:{dbf:132331,base:[2,1],kind:'converter'},BG36_318_G:{dbf:132332,base:[4,2],kind:'converter'}},
 selected=i=>i.gameState?.allCards?.cardsSource?.immutable===true&&i.gameState.allCards.cardsSource.sha256===SOURCE,
 boundCatalog=cards=>cards?.cardsSource?.immutable===true&&cards.cardsSource.sha256===SOURCE&&!!cards.cardCatalogIdentity&&typeof cards.resolveCardFacts==='function',
 reject=s=>{
  const error=Error('deity-event-current-source-unbound:'+s.cardId);
  error.sdkBoundary=true;
  throw error;
 };
const castSource=require('../../brain/deity-spell-source'),portraitSource=require('../../brain/deity-portrait-source');
const {deityCardId}=require('../../brain/deity-state'),frozenCards=require('../../data/card-catalog.json').records;
const CAST_HASHES={'vicious-mindslasher':'aadbff04a9b1e8b0e02e34a0c341aff0316a379bb2f4fa7c98b0905466dcfa67',
 'sha-of-fear':'3b336638ab871f9812e601145d76f8d08a5ec4acca074c802d66049e2c51a68d'};
function assertCurrentCastSource(source,cards){
 if(source.silenced===true||source.dormant===true)return;
 const r=castSource.RULES[source.cardId],pair=[source.scriptDataNum1,source.scriptDataNum2],
  parameters={TAG_SCRIPT_DATA_NUM_1:pair[0],TAG_SCRIPT_DATA_NUM_2:pair[1]};
 if(!r||!castSource.definitionMatches(source.cardId,cards.getCard(source.cardId))
  ||source.silenced!==false||source.dormant!==false||!integer(source.entityId)||source.entityId<=0||pair.some(n=>!integer(n))
  ||r.kind==='self'&&pair.some((n,i)=>n!==r.pair[i])||[3,4,5,6].some(n=>source['scriptDataNum'+n]!=null&&source['scriptDataNum'+n]!==0)
  ||!castSource.currentMatches(r,source.cardText,parameters))return reject(source);
 return pair;
}
// Same corrected callback in combat and recruit projections. Keep all stat
// changes in the fixed SDK; a caller either supplies its bound pair or binds
// the current SDK source before invocation. No persistent helper overrides.
function applyCurrentTerror(source,input,{stats,deity},pair=assertCurrentCastSource(source,input.gameState.allCards)){
 if(source.silenced===true||source.dormant===true)return;
 const [attack,health]=pair;
 for(const target of input.board)stats.modifyStats(target,source,attack,health,input.board,input.hero,input.gameState);
 deity.incrementDeitySecretStats(input.hero,attack,health);
}
const findCurrentOnBoardDeity=(board,cards,deity)=>board.find(e=>deity.isDeityCard(e.cardId,cards)&&e.health>0&&!e.definitelyDead);
function install({simDir,version,refVersion,GameTag}){
 const metadata={id:ID,engine:version,reference:refVersion,sourceSha256:SOURCE},hashes=combinations[version+'/'+refVersion],files={};
 if(!hashes)return {...metadata,installed:false,reason:'different-engine-version'};
 for(const [name,filename]of Object.entries({aphlass:'cards/impl/minion/harbinger-aphlass',converter:'cards/impl/minion/faceless-converter',deity:'simulation/deity'})){
  const file=path.join(simDir,'dist/'+filename+'.js');if(!fs.existsSync(file)||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==hashes[name])return {...metadata,installed:false,reason:'different-engine-hook'};files[name]=file;
 }
 if(version==='1.1.773'&&refVersion==='3.0.218'){
  for(const [name,hash]of Object.entries(CAST_HASHES)){
   const file=path.join(simDir,'dist/cards/impl/minion/'+name+'.js');
   if(!fs.existsSync(file)||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==hash)return {...metadata,installed:false,reason:'different-deity-cast-hook'};
   files[name]=file;
  }
 }
 const aphlass=require(files.aphlass).HarbingerAphlass,converter=require(files.converter).FacelessConverter;
 if(installed.has(aphlass))return installed.get(aphlass);
 const oldDiscard=aphlass.onDiscard,oldDeath=converter.deathrattleEffect,oldGlobal=converter.onGlobalInfoUpdated,
  deity=require(files.deity),oldOnBoard=deity.getOnBoardDeity;
 // The SDK's entity-mechanic cache is keyed only by card ID, so a previous
 // raw-source lookup can hide a God from a later catalog-bound service.
 // Preserve its lookup for every other service; current bound facts are uncached.
 deity.getOnBoardDeity=(board,cards)=>boundCatalog(cards)
  ?findCurrentOnBoardDeity(board,cards,deity)
  :oldOnBoard(board,cards);
 function sourceBound(source,board,hero,input,death=false){
  const d=defs[source.cardId],card=input.gameState.allCards.getCard(source.cardId),pair=[source.scriptDataNum1,source.scriptDataNum2],witness=source.deityEventObservedPair,
   rawSource=input.gameState.phase==='recruit'&&input.gameState.recruitCurrentDeitySources?.find(e=>e.id===source.entityId&&e.cardId===source.cardId),
   projected=rawSource&&rawSource.id===source.entityId&&rawSource.cardId===source.cardId
    &&(require('../../brain/minion-copy').historyCopySource(rawSource,rawSource.tags.CONTROLLER)
     ||require('../../brain/minion-copy').originalParameterSource(rawSource,rawSource.tags.CONTROLLER,input.gameState.allCards)
     ||require('../../brain/sdk-discard-growth').mergedAphlassSource(rawSource,rawSource.tags.CONTROLLER,input.gameState.allCards))
    &&pair.every((value,i)=>value===require('../../data/current-script-slots').read(rawSource,i+1).value),
   present=Array.isArray(board)&&board.includes(source),detached=death&&Array.isArray(board)&&input.deadEntity===source
    &&(typeof source.health==='number'&&Number.isFinite(source.health)&&source.health<=0||source.definitelyDead===true)&&board.every(e=>e.entityId!==source.entityId);
  if(!d||card?.id!==source.cardId||card.dbfId!==d.dbf||card.type!=='Minion'||card.set!=='Battlegrounds'||card.text!==texts[d.kind]
   ||card.tags?.CARDTEXT!=null&&card.tags.CARDTEXT!==texts[d.kind]
   ||card.tags?.[d.kind==='aphlass'?'TRIGGER_VISUAL':'DEATHRATTLE']!==1
   ||[...d.base,null,null,null,null].some((v,i)=>{const key='TAG_SCRIPT_DATA_NUM_'+(i+1);
    return (card.scriptNums?.[i]??card.tags?.[key]??null)!==v||card.tags?.[key]!=null&&card.tags[key]!==v;})
   ||!(integer(source.entityId)&&source.entityId>0||projected)||!Array.isArray(board)||!present&&!detached||typeof hero?.friendly!=='boolean'||source.friendly!==hero.friendly
   ||source.silenced!==false||source.dormant!==false||pair.some(n=>!integer(n))
   ||[3,4,5,6].some(n=>{
    const value=source['scriptDataNum'+n];
    return value!=null&&(d.kind==='aphlass'&&n<=4?!integer(value):value!==0);
   })
   ||witness!=null&&(!Array.isArray(witness)||witness.length!==2||witness.some((v,i)=>!integer(v)||v!==pair[i])))return reject(source);
  const rendered=card.text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
  if(source.cardText!=null&&![card.text,rendered].includes(source.cardText))return reject(source);
  return {d,card,pair};
 }
 function targetBound(source,board,hero,input,pair,allowZeroResource=false){
  if(!boundCatalog(input.gameState.allCards))return reject(source);
  const secrets=(hero.secrets||[]).filter(s=>s.cardId==='BG_OldGod');if(secrets.length!==1)return reject(source);const secret=secrets[0];
  const expected=deityCardId(secret.scriptDataNum6);
  if(!expected)return reject(source);
  const read=(tag,slot)=>{const hasTag=Object.hasOwn(secret.tags||{},tag),hasSlot=Object.hasOwn(secret,slot),a=secret.tags?.[tag],b=secret[slot];
   if(!hasTag&&!hasSlot||hasTag&&!integer(a)||hasSlot&&!integer(b)||hasTag&&hasSlot&&a!==b)return reject(source);return hasTag?a:b;},
   attack=read(GameTag.BACON_OLD_GOD_ATTACK,'scriptDataNum2'),health=read(GameTag.BACON_OLD_GOD_HEALTH,'scriptDataNum3');
  if(!allowZeroResource&&health<1||!integer(attack+pair[0])||!integer(health+pair[1]))return reject(source);
  const gods=board.filter(e=>deity.isDeityCard(e.cardId,input.gameState.allCards)&&e.health>0&&!e.definitelyDead);
  const golden=frozenCards[expected].identity.goldenId;
  if(gods.length>1||gods.some(e=>(e.cardId!==expected&&e.cardId!==golden)||e.friendly!==hero.friendly||![e.attack,e.health,e.maxHealth].every(integer)||e.health>e.maxHealth
    ||!integer(e.attack+pair[0])||!integer(e.health+pair[1])||!integer(e.maxHealth+pair[1])))return reject(source);
 }
 function update(source,card,pair){source.scriptDataNum1=pair[0];source.scriptDataNum2=pair[1];
  if(source.deityEventObservedPair!=null)source.deityEventObservedPair=[...pair];
  if(source.cardText!=null&&source.cardText!==card.text)source.cardText=card.text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 }
 aphlass.onDiscard=(source,input)=>{
  if(!selected(input))return oldDiscard(source,input);if(source.silenced===true||source.dormant===true)return;
  const {d,card,pair}=sourceBound(source,input.board,input.hero,input),next=pair.map((v,i)=>v+d.base[i]);if(next.some(n=>!integer(n)))return reject(source);
  targetBound(source,input.board,input.hero,input,pair);
  deity.buffYourDeity(input.hero,input.board,source,...pair,input.gameState);
  // The client stores the applied amount separately from the next discard.
  [source.scriptDataNum3,source.scriptDataNum4]=pair;
  update(source,card,next);
 };
 converter.deathrattleEffect=(source,input)=>{
  if(!selected(input))return oldDeath(source,input);if(source.silenced===true||source.dormant===true)return;
  const {pair}=sourceBound(source,input.boardWithDeadEntity,input.boardWithDeadEntityHero,input,true);
  targetBound(source,input.boardWithDeadEntity,input.boardWithDeadEntityHero,input,pair);
  deity.buffYourDeity(input.boardWithDeadEntityHero,input.boardWithDeadEntity,source,...pair,input.gameState);
 };
 converter.onGlobalInfoUpdated=(source,input)=>{
  if(!selected(input))return oldGlobal?.(source,input);if(source.silenced===true||source.dormant===true)return;
  const values=(input.values||[]).filter(v=>v.type==='TavernSpellsCastThisGame'&&v.newValue!==v.oldValue);if(!values.length)return;
  if(values.some(v=>!integer(v.oldValue)||!integer(v.newValue)||v.newValue<v.oldValue))return reject(source);
  const {d,card,pair}=sourceBound(source,input.board,input.hero,input),delta=values.reduce((sum,v)=>sum+v.newValue-v.oldValue,0),next=pair.map((v,i)=>v+delta*d.base[i]);
  if(!integer(delta)||next.some(n=>!integer(n)))return reject(source);update(source,card,next);
 };
 if(files['sha-of-fear']){
  const mind=require(files['vicious-mindslasher']).ViciousMindslasher,terror=require(files['sha-of-fear']).ShaOfFear,
   oldMind=mind.onTavernSpellCast,oldTerror=terror.onTavernSpellCast,stats=require(path.join(simDir,'dist/simulation/stats.js'));
  const bindCast=(source,input)=>{
   const pair=assertCurrentCastSource(source,input.gameState.allCards),board=input.board,hero=input.hero;
   if(!Array.isArray(board)||!board.includes(source)||typeof hero?.friendly!=='boolean'||source.friendly!==hero.friendly
    ||new Set(board.map(e=>e.entityId)).size!==board.length
    ||board.some(e=>e.friendly!==hero.friendly||![e.attack,e.health,e.maxHealth].every(integer)||e.health<1||e.health>e.maxHealth
     ||![e.attack+pair[0],e.health+pair[1],e.maxHealth+pair[1]].every(integer)))return reject(source);
   targetBound(source,board,hero,input,pair,true);return pair;
  };
  mind.onTavernSpellCast=(source,input)=>{
   if(!selected(input))return oldMind(source,input);if(source.silenced===true||source.dormant===true)return;
   bindCast(source,input);
   const portraits=(input.hero.trinkets||[]).filter(e=>e.cardId===portraitSource.ID);
   if(portraits.length>1||portraits.some(e=>!portraitSource.combatBound(e,input.gameState.allCards)))return reject(source);
   return oldMind(source,input);
  };
  terror.onTavernSpellCast=(source,input)=>{
   if(!selected(input))return oldTerror(source,input);if(source.silenced===true||source.dormant===true)return;
   return applyCurrentTerror(source,input,{stats,deity},bindCast(source,input));
  };
 }
 const result=Object.freeze({...metadata,hookSha256:hashes,...(files['sha-of-fear']?{castHookSha256:CAST_HASHES}:{}),installed:true,scope:'current paired source amounts incl0 and full cast definitions, known unique same-side Deity resource and matching living God if present; actual discard/death/new-cast events and fixed cast dispatch/portrait passive; unknown resources never default; recruit/input/live/whole-battle acceptance separate'});
 installed.set(aphlass,result);return result;
}
module.exports={install,assertCurrentCastSource,applyCurrentTerror,findCurrentOnBoardDeity};
