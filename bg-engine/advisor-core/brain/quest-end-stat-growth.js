'use strict';
const _reqSdkEndTurn = () => require('./sdk-end-turn');
// Reward selectors bind current recipients; the existing trinket stat
// projector and fixed SDK own the actual grants and stat-gain callbacks.
const rules={
 BG24_Reward_136:{dbf:93069,selector:'low-tier-three',attack:3,health:3},
 BG24_Reward_331:{dbf:95631,selector:'distinct-types',attack:1,health:1},
 BG27_Reward_804:{dbf:104675,selector:'without-taunt',attack:1,health:2},
 BG24_Reward_708:{dbf:97118,selector:'right-missing-health',attack:1,health:0},
 BG24_Reward_115:{dbf:89947,selector:'right-stealth',attack:0,health:8},
 BG24_Reward_107:{dbf:89449,selector:'battlecry-two',attack:0,health:0},
 BG24_Reward_362:{dbf:97445,selector:'shifter-arrival',attack:0,health:0},
},current=require('../data/current-visible-state'),activity=require('../data/current-activity'),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 supports=e=>Object.hasOwn(rules,e?.cardId);
function inspect(ctx,source,cards){
 const r=rules[source?.cardId],c=r&&cards.getCard(source.cardId,false),f=r&&require('../data/card-catalog.json').records[source.cardId],
  boundary=reason=>({status:'observation-boundary',reason});
 if(!r||c?.dbfId!==r.dbf||c.type!=='Battleground_quest_reward'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText||!current.visible(source,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})
  ||source.tags.CONTROLLER!==ctx.playerId||[source.tags.CARDTEXT,source.cardText].some(t=>t!=null&&plain(t)!==plain(c.text)))
  return boundary('end-quest-stat-current-source-unbound');
 const board=[];
 for(const e of ctx.board){
  const dormant=activity.read(e,'DORMANT').value;
  if(dormant===true)continue;
  if(dormant!==false||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'
   ||![e.tags.ATK,e.tags.HEALTH].every(integer))return boundary('end-quest-stat-current-board-unobserved');
  board.push(e);
 }
 let recipients=board,multiplier=1,sets=null;
 if(r.selector==='low-tier-three'){
  const tiers=board.map(e=>e.tier??e.tags.TECH_LEVEL??cards.resolveCardFacts?.(e.cardId)?.printed.tier??cards.getCard(e.cardId,false)?.techLevel);
  if(tiers.some(n=>!Number.isSafeInteger(n)||n<1||n>7))return boundary('end-quest-stat-current-tiers-unobserved');
  const pool=board.filter((_,i)=>tiers[i]<=3).map(id),size=Math.min(3,pool.length);sets=[];
  const choose=(from,selected)=>{if(selected.length===size){sets.push(selected);return;}
   for(let i=from;i<=pool.length-(size-selected.length);i++)choose(i+1,[...selected,pool[i]]);};
  choose(0,[]);
 }else if(r.selector==='battlecry-two'){
  const pool=[];
  for(const e of board){
   const c=cards.getCard(e.cardId,false),has=e.tags.BATTLECRY==null?c?.mechanics?.includes('BATTLECRY'):e.tags.BATTLECRY===1;
   if(!has)continue;
   const silenced=activity.read(e,'SILENCED').value;
   if(silenced===null)return boundary('end-quest-current-battlecry-activity-unobserved');
   if(!silenced)pool.push(id(e));
  }
  sets=pool.length<2?[pool]:pool.flatMap(a=>pool.filter(b=>b!==a).map(b=>[a,b]));
 }else if(r.selector==='distinct-types'){
  const count=require('./scheduled-trinket-income').typeCount({...ctx,board},cid=>cards.getCard(cid,false));
  if(!count?.exact)return boundary('end-quest-stat-current-types-unobserved');
  multiplier=count.value;
 }else if(r.selector==='without-taunt'){
  if(board.some(e=>!require('../data/current-bonus-keywords').knowledge(e).taunt))return boundary('end-quest-stat-current-taunt-unobserved');
  multiplier=board.filter(e=>e.tags.TAUNT===1).length;recipients=board.filter(e=>e.tags.TAUNT!==1);
 }else if(r.selector==='shifter-arrival'){
  const token=cards.getCard('BGS_029',false),gold=cards.getCard('TB_BaconUps_095',false);
  if(token?.dbfId!==57742||gold?.dbfId!==60233||token.name!=='百变泽鲁斯'||token.type!=='Minion'
   ||token.battlegroundsPremiumDbfId!==gold.dbfId||token.text!=='如果这张牌在你的手牌中，每个回合都会随机变成一张随从牌。保留附加效果。')
   return boundary('end-quest-shifter-frozen-token-unbound');
  recipients=[];
 }else{
  recipients=board.length?[board.at(-1)]:[];
  if(r.selector==='right-missing-health'){
   if(recipients.length&&(!integer(ctx.heroMaxHealth)||!integer(ctx.rawHealth)||ctx.rawHealth>ctx.heroMaxHealth))
    return boundary('end-quest-stat-current-hero-max-health-unobserved');
   multiplier=recipients.length?ctx.heroMaxHealth-ctx.rawHealth:0;
  }
 }
 return {status:'known',sourceEntityId:id(source),sourceCardId:source.cardId,recipientIds:recipients.map(id),sets,
  attack:r.attack*multiplier,health:r.health*multiplier,selector:r.selector,multiplier,
  ...(r.selector==='right-stealth'?{keyword:'STEALTH',keywordDuration:'until-next-turn'}:{})};
}
function project(ctx,source,{cards,random,forecastBudget,projectedOrder=true}={}){
 if(!projectedOrder)ctx={...ctx,board:ctx.board.slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION)};
 const bound=inspect(ctx,source,cards);if(bound.status!=='known')return bound;
 const keywordEvents=[];
 if(bound.keyword&&bound.recipientIds.length){
  const r=require('./hand-keyword-primary').projectNative(ctx,{attack:0,health:0,keyword:bound.keyword,duration:bound.keywordDuration},
   bound.recipientIds[0],source,cid=>cards.getCard(cid,false),{stats:false,applyKeyword:true,cards});
  if(r.status!=='deterministic')return {status:'observation-boundary',reason:r.reasons?.[0]??'end-quest-temporary-keyword-unmodeled'};
  ctx=r.nextState;keywordEvents.push(...r.events);
 }
 let recipients=bound.recipientIds;
 if(bound.sets)try{recipients=_reqSdkEndTurn().pickProjected(bound.sets,random,{probabilityKnown:false});}
 catch(error){if(!error.sdkBoundary)throw error;return {status:'random-branch',reason:error.message,choiceCount:error.choiceCount,probabilityKnown:false};}
 if(bound.selector==='shifter-arrival'){
  const draft=require('./state-semantics').makeSearchState(ctx),r=_reqSdkEndTurn().project(draft,source,
   {cards,projectedOrder:true,random,primaryHandCards:['BGS_029']});
  return r.status!=='modeled'?r:{...r,nextState:draft,unknown:[...(r.unpriced??[]),'shifter-next-own-turn-random-form-unobserved']};
 }
 if(bound.selector==='battlecry-two'){
  if(!recipients.length)return {status:'modeled',nextState:ctx,events:[],unknown:[]};
  const draft=require('./state-semantics').makeSearchState(ctx),r=_reqSdkEndTurn().project(draft,source,
   {cards,projectedOrder:true,random,endBattlecryTargets:recipients});
  return r.status!=='modeled'?r:{...r,nextState:draft,unknown:r.unpriced??[]};
 }
 const statSource={entityId:bound.sourceEntityId,cardId:bound.sourceCardId,selector:'bound-ids',recipientIds:recipients,
  attack:bound.attack,health:bound.health},r=require('./end-turn-trinket').projectStatSources(ctx,[statSource],1,
   {cards,cardFor:cid=>cards.getCard(cid,false),forecastBudget,random});
 return r.status!=='modeled'?r:{...r,nextState:r.draft,events:[...keywordEvents,...r.events].map(e=>({...e,trigger:'end-quest-'+bound.selector,
  selection:'current-source-and-recipient-set',actualGainConfirmed:false}))};
}
module.exports={RULES:rules,supports,inspect,project};
