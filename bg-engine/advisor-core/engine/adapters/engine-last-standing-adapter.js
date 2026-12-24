'use strict';
const path=require('path'),{CURRENT_CARDS_SHA256:SOURCE,isImmutableBoundCards,verifyEngineHookFile}=require('../adapter-kit'),HOOK='83e48cace04f66ed24495c9e085a3ecd3791d7420ba95be2c1dc8c47c679e3ad',
 ID='frozen-last-standing-separate-triggers/v1',installed=new WeakMap(),integer=n=>Number.isSafeInteger(n)&&n>=0,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),defs={
 BG34_320:{dbfId:127109,text:'进击：使每个类型的各一个友方随从永久获得+{0}/+{1}。',
  improvingText:'进击：使每个类型的各一个友方随从永久获得+{0}/+{1}并提升此效果。',triggers:1},
 BG34_320_G:{dbfId:127110,text:'进击：使每个类型的各一个友方随从永久获得+{0}/+{1}，触发两次。',
  improvingText:'进击：使每个类型的各一个友方随从永久获得+{0}/+{1}并提升此效果，触发两次。',triggers:2}};
function install({simDir,version,refVersion}){
 const verified=verifyEngineHookFile({id:ID,simDir,relFile:'dist/cards/impl/minion/the-last-one-standing.js',version,refVersion,expectedHookSha256:HOOK});
 if(!verified.ok)return {...verified.metadata,installed:false,reason:verified.reason};
 const {metadata,file,sha256:hash}=verified;
 const hook=require(file).TheLastOneStanding;if(installed.has(hook))return installed.get(hook);const original=hook.rally,utils=require(path.join(simDir,'dist/utils.js')),
  current=require('../../data/upstream-rule-loader').load(simDir,'dist/cards/impl/minion/the-last-one-standing.js').TheLastOneStanding;
 hook.rally=(source,input)=>{const cards=input.gameState.allCards;if(!isImmutableBoundCards(cards,SOURCE))return original(source,input);
  const def=defs[source.cardId],card=cards.getCard(source.cardId),facts=require('../../data/card-catalog.json').records[source.cardId],
   attack=source.scriptDataNum1,health=source.scriptDataNum2,text=plain(facts?.printed.templateText),improving=text===def?.improvingText,
   rendered=text.replaceAll('{0}',String(attack)).replaceAll('{1}',String(health));
  if(!def||card?.id!==source.cardId||card.dbfId!==def.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
   ||plain(card.text)!==text||text!==def.text&&!improving
   ||facts.printed.scriptSlots.some((v,i)=>(card.scriptNums?.[i]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==v)
   ||!integer(attack)||!integer(health)||[3,4,5,6].some(n=>source['scriptDataNum'+n]!=null)||source.silenced!==false||source.dormant!==false
   ||!input.attackingBoard?.includes(source)||typeof input.attackingHero?.friendly!=='boolean'||source.friendly!==input.attackingHero.friendly
   ||source.cardText!=null&&![text,rendered].includes(plain(source.cardText)))throw Error('last-standing-current-source-unbound:'+source.cardId);
  if(improving&&def.triggers===1){
   utils.grantStatsToMinionsOfEachType(source,input.attackingBoard,input.attackingHero,attack,health,input.gameState);
   source.scriptDataNum1=attack+facts.printed.scriptSlots[0];
   source.scriptDataNum2=health+facts.printed.scriptSlots[1];
   if(source.cardText!=null&&plain(source.cardText)===rendered)
    source.cardText=text.replaceAll('{0}',String(source.scriptDataNum1)).replaceAll('{1}',String(source.scriptDataNum2));
   return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
  }
  for(let n=0;n<def.triggers;n++){
   utils.grantStatsToMinionsOfEachType(source,input.attackingBoard,input.attackingHero,attack,health,input.gameState);
   if(improving){
    const error=Error('last-standing-golden-improvement-order-unobserved:'+source.cardId);error.sdkBoundary=true;throw error;
   }
  }
  return {dmgDoneByAttacker:0,dmgDoneByDefender:0};
 };
 const result=Object.freeze({...metadata,hookSha256:hash,installed:true,upstreamRuleVersion:'1.1.779',
  scope:'current paired slots; normal improving Rally delegates to selected upstream; golden repeats keep independent selectors and unobserved improvement order boundary'});installed.set(hook,result);return result;
}
module.exports={install};
