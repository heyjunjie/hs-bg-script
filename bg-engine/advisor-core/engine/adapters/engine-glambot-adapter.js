'use strict';
const path=require('node:path');
const {CURRENT_CARDS_SHA256:SOURCE,isImmutableBoundCards,verifyEngineHookFile}=require('../adapter-kit');
const HOOK='924bb3471cb0e81ba5d8822183d4c8329cfe60590f0241ca47eed4919f32eea7',
 ID='frozen-glambot-current-slots/v1',installed=new WeakMap();
function install({simDir,version,refVersion,Race}){
 const verified=verifyEngineHookFile({id:ID,simDir,relFile:'dist/cards/impl/minion/glambot.js',version,refVersion,expectedHookSha256:HOOK});
 if(!verified.ok)return {...verified.metadata,installed:false,reason:verified.reason};
 const {metadata,file,sha256:hash}=verified;
 const hook=require(file).Glambot;if(installed.has(hook))return installed.get(hook);
 const original=hook.onTavernSpellCast,magnet=require(path.join(simDir,'dist/simulation/magnetize.js')),
  utils=require(path.join(simDir,'dist/utils.js'));
 hook.onTavernSpellCast=(entity,input)=>{
  const cards=input.gameState.allCards;
  // Mutable or other historical snapshots retain their selected engine.
  // The correction belongs to this exact immutable current card source.
  if(!isImmutableBoundCards(cards,SOURCE))return original(entity,input);
  const target=input.target;
  if(input.source!==input.hero||!target||entity.silenced||entity.dormant
   ||!utils.hasCorrectTribe(target,input.hero,Race.MECH,input.gameState.anomalies,cards))return;
  const bound=require('../../data/guide-spell-defs'),card=cards.getCard(entity.cardId),
   parameters=bound.currentParameters(entity.cardId,Object.fromEntries(Array.from({length:6},(_,i)=>
    ['TAG_SCRIPT_DATA_NUM_'+(i+1),entity['scriptDataNum'+(i+1)]])));
  if(!['BG36_853','BG36_853_G'].includes(entity.cardId)||!bound.guideDefinitionMatches(entity.cardId,card)||!parameters
   ||!bound.textMatches(entity.cardText,card.text,parameters))throw Error('glambot-current-source-unbound');
  const token=cards.getCard('BG31_171t');
  if(token?.id!=='BG31_171t'||token.dbfId!==116244||token.type!=='Minion'||token.set!=='Battlegrounds')
   throw Error('glambot-current-source-unbound:satellite');
  const count=entity.cardId==='BG36_853_G'?2:1;
  for(let i=0;i<count;i++){
   const donor={...token,id:'BG31_171t',attack:parameters.TAG_SCRIPT_DATA_NUM_1,health:parameters.TAG_SCRIPT_DATA_NUM_2};
   magnet.magnetizeToTarget([target],entity,[donor],input.board,input.hero,input.otherBoard,input.otherHero,input.gameState);
  }
 };
 const result=Object.freeze({...metadata,hookSha256:hash,installed:true,scope:'current-stat-bodies-and-separate-sdk-magnetic-callbacks'});
 installed.set(hook,result);return result;
}
module.exports={install};
