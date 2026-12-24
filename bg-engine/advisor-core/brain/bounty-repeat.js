'use strict';
const DEFS={BG33_825:{dbf:122520,casts:2,word:'两'},BG33_825_G:{dbf:122521,casts:3,word:'三'}},
 integer=n=>Number.isSafeInteger(n)&&n>=0,ids=new Set(['BG33_811','BG33_812','BG33_813','BG33_814','BG33_815']);
const literal=d=>`你的<b>悬赏令</b>会施放\n${d.word}次。`;
function inspect(state,spell,cardFor){
 const empty={status:'known',casts:1,sources:[]};
 const active=(state.board||[]).filter(e=>DEFS[e.cardId]&&!e.tags?.SILENCED&&!e.tags?.DORMANT&&!e.silenced&&!e.dormant),
  reject=reason=>({status:'observation-boundary',reasons:[reason]});
 if(['BG33_813','BG33_814','BG33_815'].includes(spell?.cardId)&&(state.board||[]).some(e=>DEFS[e.cardId]
  &&['SILENCED','DORMANT'].some(k=>require('../data/current-activity').read(e,k).value==null)))return reject('bounty-repeat-current-activity-unobserved');
 if(!active.length)return empty;
 if(!ids.has(spell?.cardId))return spell?.tags?.BACON_BOUNTY===1||cardFor(spell?.cardId)?.tags?.BACON_BOUNTY===1
  ?reject('bounty-repeat-primary-definition-unmodeled'):empty;
 if(active.length>1&&(state.clientBuild??state.game?.clientBuild)!==260747)return reject('bounty-repeat-multiple-source-priority-unproved');
 if(spell.tags?.BACON_BOUNTY!==1)return reject('bounty-repeat-current-bounty-mark-unobserved');
 const sources=[];
 for(const e of active){
 const d=DEFS[e.cardId],c=cardFor(e.cardId),t=e.tags||{},text=literal(d),owner=state.playerId,id=e.id??e.entityId;
 if(c?.id!==e.cardId||c.dbfId!==d.dbf||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==text
  ||c.tags?.CARDTEXT!=null&&c.tags.CARDTEXT!==text||c.tags?.AURA!==1
  ||[1,2,3,4,5,6].some(n=>(c.scriptNums?.[n-1]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+n]??null)!==null)
  ||!integer(owner)||owner<=0||!integer(id)||id<=0||t.CONTROLLER!==owner||t.CARDTYPE!=='MINION'||t.ZONE!=='PLAY'||t.AURA!==1
  ||[1,2,3,4,5,6].some(n=>t['TAG_SCRIPT_DATA_NUM_'+n]!=null)||t.CARDTEXT!=null&&t.CARDTEXT!==text||e.cardText!=null&&e.cardText!==text)
  return reject('bounty-repeat-current-source-unbound');
 sources.push({family:'bounty-repeat',entityId:id,cardId:e.cardId,dbfId:d.dbf,owner,zone:'PLAY',casts:d.casts,ruleText:text});
 }
 return {status:'known',casts:castCount(sources),sources};
}
function castCount(sources){
 return sources.reduce((n,s)=>s.family==='bounty-repeat'?n+s.casts-1:n,1);
}
function verify(source,before,after,owner,casts){
 const d=DEFS[source.cardId],text=d&&literal(d);
 return !!d&&source.dbfId===d.dbf&&source.owner===owner&&source.casts===d.casts&&casts===d.casts&&source.ruleText===text
  &&[before,after].every(e=>e&&e.id===source.entityId&&e.cardId===source.cardId&&e.controller===owner&&e.zone==='PLAY'
   &&e.cardType==='MINION'&&!e.silenced&&!e.dormant&&e.bountyAura===1&&(e.cardText==null||e.cardText===text)
   &&[1,2,3,4,5,6].every(n=>e.scriptData?.['TAG_SCRIPT_DATA_NUM_'+n]==null));
}
function physicalPlayMs(casts,baseMs=1400){return Math.max(baseMs,1200+450*(casts-1));}
function actionDurationMs(state,action,baseMs,cards){
 if(action.kind!=='play'||!ids.has(action.cardId)||!cards?.getCard)return baseMs;
 const spell=state.hand?.find(e=>(e.id??e.entityId)===action.entityId&&e.cardId===action.cardId),
  repeat=spell&&inspect(state,spell,cid=>cards.getCard(cid,false));
 return repeat?.status==='known'?physicalPlayMs(repeat.casts,baseMs):baseMs;
}
module.exports={inspect,verify,castCount,physicalPlayMs,actionDurationMs,IDS:new Set(Object.keys(DEFS))};
