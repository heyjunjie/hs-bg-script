'use strict';
const path=require('path'),{CURRENT_CARDS_SHA256:SOURCE,isImmutableBoundCards,verifyEngineHookFile}=require('../adapter-kit'),recruitPrimaries=new WeakMap(),
 HOOK='680ff563cfb15fc43db4ec06b060df8bc33bc1b13aaf27febbe39a177ab0e8ea',ID='frozen-hackerfin-distinct-keywords/v1',installed=new WeakMap(),
 fields=Object.keys(require('../../data/current-bonus-keywords').fields),integer=n=>Number.isSafeInteger(n)&&n>=0,
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),text='战吼：使你的其他随从获得+{0}/+{1}。（你的战队中每有一个不同的额外关键词都会提升！）',
 defs={BG31_148:{dbfId:115848,base:[3,2],step:1},BG31_148_G:{dbfId:115849,base:[6,4],step:2}},
 body=(e,recruit=false)=>(integer(e?.entityId)&&e.entityId>0||recruit&&typeof e?.entityId==='string')
  &&integer(e.attack)&&integer(e.health)&&e.health>0&&integer(e.maxHealth)&&e.maxHealth>=e.health,
 reject=source=>{throw Error('hackerfin-current-source-unbound:'+source.cardId);};
function install({simDir,version,refVersion}){
 const verified=verifyEngineHookFile({id:ID,simDir,relFile:'dist/cards/impl/minion/hackerfin.js',version,refVersion,expectedHookSha256:HOOK});
 if(!verified.ok)return {...verified.metadata,installed:false,reason:verified.reason};
 const {metadata,file,sha256}=verified;
 const hook=require(file).Hackerfin;if(installed.has(hook))return installed.get(hook);
 const original=hook.battlecry,stats=require(path.join(simDir,'dist/simulation/stats.js'));
 hook.battlecry=(source,input)=>{
  const cards=input.gameState.allCards;if(!isImmutableBoundCards(cards,SOURCE))return original(source,input);
  if(source.silenced===true||source.dormant===true)return true;
  const current=recruitPrimaries.get(source),def=defs[source.cardId],card=cards.getCard(source.cardId),board=input.board,
   pair=current?.pair??source.hackerfinObservedBasePair??[source.scriptDataNum1,source.scriptDataNum2];
  if(!def||card?.id!==source.cardId||card.dbfId!==def.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'||plain(card.text)!==text
   ||[...def.base,null,null,null,null].some((v,i)=>(card.scriptNums?.[i]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==v)
   ||!Array.isArray(pair)||pair.length!==2||pair.some((v,i)=>!integer(v)||!current&&v!==def.base[i]||source['scriptDataNum'+(i+1)]!==v)
   ||[3,4,5,6].some(n=>source['scriptDataNum'+n]!=null)||source.silenced!==false||source.dormant!==false
   ||!Array.isArray(board)||!board.includes(source)||typeof input.hero?.friendly!=='boolean'
   ||board.some(e=>!body(e,!!current)||e.friendly!==input.hero.friendly)||new Set(board.map(e=>e.entityId)).size!==board.length)return reject(source);
  const types=new Set();
  for(const e of board)for(const key of fields){
   if(typeof e[key]!=='boolean'||e.bonusKeywordKnowledge!=null&&e.bonusKeywordKnowledge[key]!==true)return reject(source);
   if(e[key])types.add(key);
  }
  if(current){const bonus=require('../../data/current-bonus-keywords'),roster=bonus.KEYS.filter(tag=>fields.some(field=>bonus.fields[field]===tag&&types.has(field))).sort();
   if(!Array.isArray(current.keywords)||JSON.stringify(roster)!==JSON.stringify(current.keywords))return reject(source);}
  const attack=current?pair[0]:def.base[0]+types.size*def.step,health=current?pair[1]:def.base[1]+types.size*def.step,
   rendered=(a,h)=>text.replaceAll('{0}',String(a)).replaceAll('{1}',String(h));
  if(source.cardText!=null&&![text,rendered(...def.base),rendered(attack,health)].includes(plain(source.cardText)))return reject(source);
  for(const target of board)if(target.entityId!==source.entityId)stats.modifyStats(target,source,attack,health,board,input.hero,input.gameState);
  return true;
 };
 const result=Object.freeze({...metadata,hookSha256:sha256,installed:true,scope:'combat keeps the exact unmodified base pair; scoped recruit callbacks use their bound observed current pair and roster; complete known live keywords; source and golden bound separately; no natural live acceptance'});
 installed.set(hook,result);return result;
}
// The existing recruit planner owns observed current pairs and verifies the
// keyword roster. Scope this input to its detached SDK invocation; combat
// continues through the original base-pair contract.
function recruitBattlecry(hook,source,input,{currentPair,keywordReference}){
 recruitPrimaries.set(source,{pair:currentPair,keywords:keywordReference});
 try{return hook.battlecry(source,input);}finally{recruitPrimaries.delete(source);}
}
module.exports={install,recruitBattlecry};
