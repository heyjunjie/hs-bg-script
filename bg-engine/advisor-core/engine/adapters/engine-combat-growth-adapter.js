'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 ID='frozen-combat-growth-current-slots/v1',installed=new WeakMap(),
 COMBINATIONS={'1.1.755':{reference:'3.0.211',hooks:{'lurking-leviathan':'3d044a6db6ed9b0ab7a85549cfb71cdbf536f6b6dfd38a500b1af22cb4b91304',
  hopebringer:'fec01f476d6f3b5409784aec74326c38b29f0c6ef76cd0c16923ed865ef5ce9c',
  'ultraviolet-ascendant':'717545016168aeaaa4948011da8a2a46d99428b2a54929af25f79e934efe0028',
  'showy-cyclist':'ffe09715dc930cd2025199fc44564e068366959db6dd1b65f7b73401e5eac7ba'}},
 '1.1.773':{reference:'3.0.218',hooks:{'lurking-leviathan':'8ac6523449351f787120200c994adf9cd4a86d3b7df2bbd0980904b493627b8e',
  hopebringer:'47902c821bb05096d18f874692d9b1752350cf8a203ab2c4a5daa130ed389938',
  'ultraviolet-ascendant':'57c85d681c9d4c665407f80330069dfcc3d47a6f6b68849b7a5d278e5c39d060',
  'showy-cyclist':'ffe09715dc930cd2025199fc44564e068366959db6dd1b65f7b73401e5eac7ba'}}},
 DEFS={BG35_602:{dbf:130711,slots:[null,3,null,null,null,null],text:'每当你召唤野兽时，使其获得+{1}攻击力并永久提升此效果。',step:[3,0]},
  BG35_602_G:{dbf:130712,slots:[null,6,null,null,null,null],text:'每当你召唤野兽时，使其获得+{1}攻击力并永久提升此效果。',step:[6,0]},
  BG36_364:{dbf:134411,slots:[4,3,null,null,null,null],text:'战斗开始时：使你的随从获得+{0}/+{1}。（在一个友方随从失去圣盾后永久提升！）',step:[4,3]},
  BG36_364_G:{dbf:134412,slots:[8,6,null,null,null,null],text:'战斗开始时：使你的随从获得+{0}/+{1}。（在一个友方随从失去圣盾后永久提升！）',step:[8,6]}},
 integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 body=e=>[e?.attack,e?.health,e?.maxHealth].every(integer)&&e.maxHealth>0&&e.health<=e.maxHealth,
 reject=(entity,detail='')=>{throw Error('combat-growth-current-source-unbound:'+entity.cardId+(detail?':'+detail:''));},
 selected=input=>input.gameState.allCards.cardsSource?.immutable===true&&input.gameState.allCards.cardsSource.sha256===SOURCE,
 rendered=(entity,template)=>template.replace(/\{(\d+)\}/g,(token,index)=>integer(entity['scriptDataNum'+(Number(index)+1)])?String(entity['scriptDataNum'+(Number(index)+1)]):token);
function bound(entity,input,board,hero){
 if(entity.silenced!==false||entity.dormant!==false)return reject(entity,'activity');
 const d=DEFS[entity.cardId],c=input.gameState.allCards.getCard(entity.cardId);
 if(!d||c?.id!==entity.cardId||c.dbfId!==d.dbf||c.type!=='Minion'||c.set!=='Battlegrounds'||plain(c.text)!==d.text
  ||d.slots.some((n,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==n)
  ||!integer(entity.entityId)||entity.entityId<=0||!Array.isArray(board)||!board.includes(entity)
  ||typeof hero?.friendly!=='boolean'||entity.friendly!==hero.friendly)return reject(entity);
 const isLevi=['BG35_602','BG35_602_G'].includes(entity.cardId);
 for(let n=1;n<=6;n++){
  const value=entity['scriptDataNum'+n],required=isLevi?n===2:n<=2,cache=isLevi?n===1:n===3||n===4;
  if(required?!integer(value):cache?value!=null&&!integer(value):value!=null)return reject(entity,'current-slots');
 }
 if(entity.cardText!=null&&![plain(c.text),plain(rendered(entity,c.text))].includes(plain(entity.cardText)))return reject(entity,'current-text');
 return {d,c};
}
function updateRendered(entity,c){
 if(entity.cardText!=null&&plain(entity.cardText)!==plain(c.text))entity.cardText=rendered(entity,c.text);
}
function currentLobsterHistory(board, observed) {
 if(integer(observed))return observed;
 const candidates=new Set();
 for(const entity of board||[]){
  const scale=entity.cardId==='BG36_202_G'?2:entity.cardId==='BG36_202'?1:0;
  if(!scale||!integer(entity.scriptDataNum1)||!integer(entity.scriptDataNum2))continue;
  const count=entity.scriptDataNum2/scale-1;
  if(integer(count)&&entity.scriptDataNum1===entity.scriptDataNum2*2)candidates.add(count);
 }
 return candidates.size===1?candidates.values().next().value:null;
}
function bindLobsterHistory(hook){
 const original=hook.deathrattleEffect,initialized=new WeakSet();
 hook.deathrattleEffect=(source,input)=>{
  const hero=input.boardWithDeadEntityHero,knowledge=hero?.handSelfCounterKnowledge;
  const current=selected(input);
  if(current&&(source.silenced===true||source.dormant===true))return;
  if(current&&Object.hasOwn(knowledge||{},'TastyLobstersBuff')&&!initialized.has(hero)){
   const count=knowledge.TastyLobstersBuff;
   if(integer(count))hero.globalInfo.TastyLobstersBuff=count;
   else if(source.initialLobsterBoardSource)
    throw Object.assign(Error('unknown-current-combat-input:tasty-lobster:'+source.entityId+':TastyLobstersBuff'),{sdkBoundary:true});
   // Seed once per side, before the first native callback. Repeat and
   // reborn callbacks use the history already incremented by the SDK.
   initialized.add(hero);
  }
  return original(source,input);
 };
}
function assertCurrentRoaringSource(source,cards){
 if(source.silenced===true||source.dormant===true)return null;
 const raw={id:source.entityId,cardId:source.cardId,tags:{CONTROLLER:source.friendly===true?1:source.friendly===false?2:null,ZONE:'PLAY',CARDTYPE:'MINION',
  SILENCED:source.silenced===false?0:null,DORMANT:source.dormant===false?0:null,
  ...Object.fromEntries(Array.from({length:6},(_,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),source['scriptDataNum'+(i+1)]])),
  ...(source.cardText!=null?{CARDTEXT:source.cardText}:{})}},pair=require('../../data/roaring-buff').roaringBuff(raw,{cardFor:id=>cards.getCard(id)});
 if(!pair)throw Error('roaring-combat-current-source-unbound:'+source.cardId);return pair;
}
function install({simDir,version,refVersion,Race}){
 const metadata={id:ID,engine:version,reference:refVersion,sourceSha256:SOURCE},files={};
 const selectedCombination=COMBINATIONS[version];if(!selectedCombination||selectedCombination.reference!==refVersion)return {...metadata,installed:false,reason:'different-engine-version'};
 const HOOKS=selectedCombination.hooks;
 for(const [name,expected] of Object.entries(HOOKS)){
  const file=path.join(simDir,'dist/cards/impl/minion/'+name+'.js');
  if(!fs.existsSync(file)||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==expected)
   return {...metadata,installed:false,reason:'different-engine-hook',hook:name};
  files[name]=file;
 }
 const roaringHash='dff4d56f50142be2826140b400c821a058b16779ffbe00ef3459d3a16bb35672';
 if(version==='1.1.773'){
  const file=path.join(simDir,'dist/cards/impl/minion/roaring-rallier.js');
  if(!fs.existsSync(file)||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==roaringHash)
   return {...metadata,installed:false,reason:'different-roaring-hook'};
  files.roaring=file;
 }
 const levi=require(files['lurking-leviathan']).LurkingLeviathan,hope=require(files.hopebringer).Hopebringer,
  uv=require(files['ultraviolet-ascendant']).UltravioletAscendant,cyclist=require(files['showy-cyclist']).ShowyCyclist;
 if(installed.has(levi))return installed.get(levi);
 if(version==='1.1.773')
  bindLobsterHistory(require(path.join(simDir,'dist/cards/impl/minion/tasty-lobster.js')).TastyLobster);
 const oldLevi=levi.onOtherSpawned,oldStart=hope.startOfCombat,oldShield=hope.onDivineShieldUpdated,oldUv=uv.startOfCombat,oldCyclist=cyclist.deathrattleSpawn,
  stats=require(path.join(simDir,'dist/simulation/stats.js')),utils=require(path.join(simDir,'dist/utils.js'));
 levi.onOtherSpawned=(entity,input)=>{
  if(!selected(input))return oldLevi(entity,input);
  if(entity.silenced||entity.dormant||input.spawned?.entityId===entity.entityId)return;
  if(!body(input.spawned))return reject(entity,'spawn-stats');
  if(!utils.hasCorrectTribe(input.spawned,input.hero,Race.BEAST,input.gameState.anomalies,input.gameState.allCards))return;
  // Frozen normal/golden defaults and the selected implementation bind their
  // distinct +3/+6 steps; current benefit still comes only from slot2.
  const {d,c}=bound(entity,input,input.board,input.hero),amount=entity.scriptDataNum2,next=amount+d.step[0];
  if(!integer(next)||!input.board.includes(input.spawned)||input.spawned.friendly!==input.hero.friendly||!body(input.spawned))return reject(entity,'spawn');
  stats.modifyStats(input.spawned,entity,amount,0,input.board,input.hero,input.gameState);
  entity.scriptDataNum1=amount;entity.scriptDataNum2=next;updateRendered(entity,c);
 };
 hope.startOfCombat=(entity,input)=>{
  if(!selected(input))return oldStart(entity,input);
  if(entity.silenced||entity.dormant)return true;
  bound(entity,input,input.playerBoard,input.playerEntity);
  if(input.playerBoard.some(e=>e.friendly!==input.playerEntity.friendly||!body(e)))return reject(entity,'recipients');
  for(const target of input.playerBoard)stats.modifyStats(target,entity,entity.scriptDataNum1,entity.scriptDataNum2,input.playerBoard,input.playerEntity,input.gameState);
  return true;
 };
 hope.onDivineShieldUpdated=(entity,input)=>{
  if(!selected(input))return oldShield(entity,input);
  if(entity.silenced||entity.dormant||input.previousValue!==true||input.newValue!==false||input.target?.divineShield!==false)return;
  const {d,c}=bound(entity,input,input.board,input.hero);
  if(!input.board.includes(input.target)||input.target.friendly!==input.hero.friendly
   ||![entity.scriptDataNum1+d.step[0],entity.scriptDataNum2+d.step[1]].every(integer))return reject(entity,'shield-transition');
  entity.scriptDataNum1+=d.step[0];entity.scriptDataNum2+=d.step[1];updateRendered(entity,c);
 };
 const uvText='战斗开始时：使你的其他元素获得+{0}/+{1}。（在你使用一张元素牌后提升！）',
  cyclistText='亡语：使你的所有纳迦获得+{1}/+{3}。（在本局对战中，你每施放3个法术都会提升！）@亡语：使你的所有纳迦获得+{1}/+{3}。（施放{2}/3个法术即可提升！）',
  catalog=require('../../data/card-catalog.json').records,
  ultraviolet={text:uvText,benefit:[1,2],race:Race.ELEMENTAL,excludeSelf:true},
  cyclistRule={text:cyclistText,benefit:[2,4],race:Race.NAGA},
  tribalDefs={BG31_810:ultraviolet,BG31_810_G:ultraviolet,BG31_925:cyclistRule,BG31_925_G:cyclistRule},
  tribalReject=source=>{throw Error('tribal-combat-current-source-unbound:'+source.cardId);};
 function tribalPrimary(source,board,hero,input){
  const d=tribalDefs[source.cardId],facts=catalog[source.cardId],card=input.gameState.allCards.getCard(source.cardId),sourcePresent=Array.isArray(board)&&board.includes(source),
   detachedDeath=d&&!d.excludeSelf&&Array.isArray(board)&&input.deadEntity===source
    &&(typeof source.health==='number'&&Number.isFinite(source.health)&&source.health<=0||source.definitelyDead===true)
    &&board.every(e=>e.entityId!==source.entityId);
  if(!d||card?.id!==source.cardId||card.dbfId!==facts.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'||plain(card.text)!==d.text
   ||facts.printed.scriptSlots.some((n,i)=>(card.scriptNums?.[i]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==n)
   ||!integer(source.entityId)||source.entityId===0||source.silenced!==false||source.dormant!==false
   ||!Array.isArray(board)||!sourcePresent&&!detachedDeath||typeof hero?.friendly!=='boolean'||source.friendly!==hero.friendly
   ||board.some(e=>e.friendly!==hero.friendly)||new Set(board.map(e=>e.entityId)).size!==board.length
   ||d.benefit.some(n=>!integer(source['scriptDataNum'+n]))||d.excludeSelf&&(!body(source)||source.definitelyDead===true))return tribalReject(source);
  const accepted=[d.text,...d.text.split('@')].flatMap(t=>[t,plain(rendered(source,t))]);
  if(source.cardText!=null&&!accepted.includes(plain(source.cardText)))return tribalReject(source);
  const targets=[];for(const e of board){
   if(d.excludeSelf&&e.entityId===source.entityId)continue;
   if(!utils.hasCorrectTribe(e,hero,d.race,input.gameState.anomalies,input.gameState.allCards))continue;
   if(typeof e.health!=='number'||!Number.isFinite(e.health))return tribalReject(source);
   if(e.health<=0||e.definitelyDead===true)continue;if(!body(e))return tribalReject(source);targets.push(e);
  }
  const [attack,health]=d.benefit.map(n=>source['scriptDataNum'+n]);
  for(const target of targets)stats.modifyStats(target,source,attack,health,board,hero,input.gameState);
 }
 uv.startOfCombat=(source,input)=>{
  if(!selected(input))return oldUv(source,input);if(source.silenced===true||source.dormant===true)return true;
  tribalPrimary(source,input.playerBoard,input.playerEntity,input);return true;
 };
 cyclist.deathrattleSpawn=(source,input)=>{
  if(!selected(input))return oldCyclist(source,input);if(source.silenced===true||source.dormant===true)return [];
  tribalPrimary(source,input.boardWithDeadEntity,input.boardWithDeadEntityHero,input);return [];
 };
 if(files.roaring){const roaring=require(files.roaring).RoaringRallier,original=roaring.onWheneverAnotherMinionAttacks;
  roaring.onWheneverAnotherMinionAttacks=(source,input)=>{
   if(!selected(input))return original(source,input);
   const result={dmgDoneByAttacker:0,dmgDoneByDefender:0};if(source.silenced===true||source.dormant===true||source===input.attacker)return result;
   const pair=assertCurrentRoaringSource(source,input.gameState.allCards),board=input.attackingBoard,hero=input.attackingHero,target=input.attacker;
   if(!Array.isArray(board)||!board.includes(source)||!board.includes(target)||typeof hero?.friendly!=='boolean'
    ||source.friendly!==hero.friendly||target.friendly!==hero.friendly||!body(target))throw Error('roaring-combat-current-source-unbound:'+source.cardId);
   if(utils.hasCorrectTribe(target,hero,Race.DRAGON,input.gameState.anomalies,input.gameState.allCards))
    stats.modifyStats(target,source,pair.attack,pair.health,board,hero,input.gameState);
   return result;
  };
 }
 const result=Object.freeze({...metadata,hookSha256:{...HOOKS,...(files.roaring?{'roaring-rallier':roaringHash}:{})},installed:true,
  scope:'normal/golden Leviathan current slot2 and +3/+6; normal/golden Hopebringer current1/2 and +4/3 or+8/6; current Ultraviolet1/2 and Cyclist2/4 on living typed recipients, zero retained; current773 normal/golden Roaring attack1/2; caches and unknown future history do not supply benefit'});
 installed.set(levi,result);return result;
}
module.exports={install,assertCurrentRoaringSource,currentLobsterHistory};
