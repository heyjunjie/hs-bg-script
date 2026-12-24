'use strict';
// Current cast authority is distinct from the historical arithmetic fixtures.
const SELF='每当你施放一个酒馆法术，使本随从和你的<b>神明</b>获得+{0}/+{1}。',
 BOARD='每当你施放一个酒馆法术，使你的随从和<b>神明</b>获得+{0}/+{1}。';
const RULES={BG36_108:{dbf:131714,pair:[1,2],kind:'self',text:SELF},
 BG36_108_G:{dbf:131715,pair:[2,4],kind:'self',text:SELF},
 BG36_111:{dbf:131720,pair:[3,3],kind:'board',text:BOARD},
 BG36_111_G:{dbf:131721,pair:[6,6],kind:'board',text:BOARD}};
const integer=n=>Number.isSafeInteger(n)&&n>=0,slots=require('../data/current-script-slots');
function currentMatches(rule,text,parameters){
 return text==null||require('../data/guide-rule-text').exactVariants(rule.text,parameters).includes(text);
}
function definitionMatches(cardId,c){
 const r=RULES[cardId];return !!r&&c?.id===cardId&&c.dbfId===r.dbf&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===r.text&&(c.tags?.CARDTEXT==null||c.tags.CARDTEXT===r.text)
  &&[1,2,3,4,5,6].every(n=>{const expected=n<=2?r.pair[n-1]:null,key='TAG_SCRIPT_DATA_NUM_'+n;
   return (c.scriptNums?.[n-1]??c.tags?.[key]??null)===expected&&(c.tags?.[key]==null||c.tags[key]===expected);});
}
function inspect(unit,cardFor,{allowHand=false}={}){
 const r=RULES[unit?.cardId],c=r&&cardFor(unit.cardId),t=unit?.tags||{};
 if(!definitionMatches(unit?.cardId,c)
  ||!integer(t.CONTROLLER)||t.CONTROLLER<=0||!(allowHand?['PLAY','HAND'].includes(t.ZONE):t.ZONE==='PLAY')||t.CARDTYPE!=='MINION')return null;
 const attack=slots.read(unit,1).value,health=slots.read(unit,2).value,
  parameters={TAG_SCRIPT_DATA_NUM_1:attack,TAG_SCRIPT_DATA_NUM_2:health};
 if(![attack,health].every(integer)||r.kind==='self'&&(attack!==r.pair[0]||health!==r.pair[1])
  ||!require('../data/current-script-slots').unused(unit,3)
  ||!currentMatches(r,t.CARDTEXT,parameters)||!currentMatches(r,unit.cardText,parameters))return null;
 return {attack,health,source:{family:'deity-cast-engine',entityId:unit.id??unit.entityId,cardId:unit.cardId,
  dbfId:r.dbf,owner:t.CONTROLLER,zone:t.ZONE,kind:r.kind,ruleText:r.text,attack,health,parameters}};
}
function verify(source,before,after,{consumedAfterCast=false}={}){
 const r=RULES[source.cardId],p=source.parameters;
 if(!r||source.dbfId!==r.dbf||source.kind!==r.kind||source.ruleText!==r.text||source.zone!=='PLAY'
  ||![source.attack,source.health].every(integer)||source.attack!==p?.TAG_SCRIPT_DATA_NUM_1||source.health!==p?.TAG_SCRIPT_DATA_NUM_2
  ||r.kind==='self'&&(source.attack!==r.pair[0]||source.health!==r.pair[1]))return false;
 return [before,after].every((e,i)=>e&&e.id===source.entityId&&e.cardId===source.cardId&&e.controller===source.owner
  &&(e.zone==='PLAY'||i===1&&consumedAfterCast)&&e.cardType==='MINION'&&!e.silenced&&!e.dormant&&currentMatches(r,e.cardText,p)
  &&[1,2].every(n=>slots.captured(e,n)===p['TAG_SCRIPT_DATA_NUM_'+n])&&slots.unusedCaptured(e,3));
}
function materializedSupported(ctx,cardFor){
 const isGod=e=>e.tags?.BACON_OLD_GOD===1||cardFor(e.cardId)?.mechanics?.includes('BACON_OLD_GOD'),
  gods=(ctx.board||[]).filter(isGod);
 if((ctx.hand||[]).some(isGod)||gods.length>1)return false;
 return !gods.length||require('./deity-state').deityReady(ctx.deity)&&gods.every(e=>e.cardId===ctx.deity.cardId
  &&e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
  &&integer(e.tags.ATK)&&integer(e.tags.HEALTH)&&e.tags.HEALTH>(e.tags.DAMAGE??0));
}
function project(ctx,engine,cardFor,cards=null){
 const raw=ctx.board.find(e=>(e.id??e.entityId)===engine.entityId&&e.cardId===engine.cardId),source=raw&&inspect(raw,cardFor),
  reject=reason=>({status:'observation-boundary',reason});
 const activity=require('../data/current-activity');
 if(!source?.source||!require('node:util').isDeepStrictEqual(source.source,engine.source)||!materializedSupported(ctx,cardFor)
  ||['SILENCED','DORMANT'].some(k=>activity.read(raw,k).value!==false))return reject('current-deity-cast-sdk-source-unbound');
 const draft=require('./state-semantics').makeSearchState(ctx),hand=JSON.stringify(draft.hand.map(e=>[e.id,e.cardId])),
  sdkSource=draft.board.find(e=>(e.id??e.entityId)===engine.entityId);
 // Complete public snapshots establish these two client defaults even when
 // their zero tags are omitted. Normalize only this isolated SDK input.
 sdkSource.tags={...sdkSource.tags,SILENCED:0,DORMANT:0};
 const r=require('./sdk-end-turn').project(draft,sdkSource,{cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,
   spellCast:{targetId:null}});
 if(r.status!=='modeled')return reject(r.reason||'current-deity-cast-sdk-unmodeled');
 if(hand!==JSON.stringify(draft.hand.map(e=>[e.id,e.cardId])))draft.flags={...draft.flags,deityPrimaryObservationRequired:true};
 const events=r.events.map(e=>({...e,kind:e.kind??'permanent-stats',sourceEntityId:engine.entityId,sourceCardId:engine.cardId,
  ...(e.zone?{targetCardId:[...(ctx[e.zone]||[])].find(t=>(t.id??t.entityId)===e.targetId)?.cardId}:{}),
  ...(e.kind==='permanent-deity-stats'?{playerEntityId:ctx.deity.playerEntityId}:{}),
  trigger:e.kind==='permanent-deity-stats'?'sdk-deity-cast-resource':engine.source.kind==='board'?'terror-tavern-cast':
   e.targetId===engine.entityId?'mindflayer-tavern-cast':(engine.neighbors||[]).includes(e.targetId)?'mindslasher-portrait-neighbor-cast':'mindflayer-deity-body-cast'}));
 return {status:'modeled',nextState:draft,events};
}
module.exports={inspect,verify,IDS:new Set(Object.keys(RULES)),definitionMatches,currentMatches,RULES,materializedSupported,project};
