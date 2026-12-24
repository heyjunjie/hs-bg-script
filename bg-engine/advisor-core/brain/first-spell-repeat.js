'use strict';
// The fixed SDK owns repeat arithmetic/consumption. The recruit adapter binds
// its ready tag to the current trinket, and rejoins the existing cast chain.
const ID='BG30_MagicItem_434',READY=4696,facts=require('../data/card-catalog.json').records[ID],
 current=require('../data/current-visible-state'),plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e?.id??e?.entityId;
function ready(e){
 const key=[String(READY),'UNKNOWN_'+READY].find(k=>Object.hasOwn(e?.tags||{},k));
 return key&&integer(e.tags[key])&&current.currentTag(e,key)?{tag:key,value:e.tags[key]}:null;
}
function identity(e,owner,cardFor){
 const c=cardFor(ID);
 if(e?.cardId!==ID||c?.dbfId!==facts.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||plain(c.text)!==plain(facts.printed.text)||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT
  ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&plain(t)!==plain(c.text)))return null;
 return c;
}
function source(e,owner,cardFor){
 const c=identity(e,owner,cardFor),r=ready(e);
 if(!c||!r)return null;
 return {family:'first-spell-repeat',entityId:id(e),cardId:ID,owner,zone:'PLAY',readyTag:r.tag,readyBefore:r.value,
  readyAfter:0,extraCasts:r.value>0?1:0,ruleText:c.text};
}
// Only the conditional next-recruit shadow starts a fresh per-turn charge.
// Current casts continue reading their observed ready state through source().
function prepareNextRecruit(ctx,cardFor){
 return {...ctx,trinkets:(ctx.trinkets||[]).map(e=>{
  if(!identity(e,ctx.playerId,cardFor))return e;
  const tag=[String(READY),'UNKNOWN_'+READY].find(k=>Object.hasOwn(e.tags,k))||'UNKNOWN_'+READY;
  return {...e,tags:{...e.tags,[tag]:1}};
 })};
}
function inspect(ctx,spell,cardFor){
 const entities=(ctx.trinkets||[]).filter(e=>e.cardId===ID&&!e.tags?.SILENCED&&!e.tags?.DORMANT);
 if(!entities.length)return {status:'known',sources:[],extraCasts:0};
 const sources=entities.map(e=>source(e,ctx.playerId,cardFor));
 if(sources.some(s=>!s))return {status:'observation-boundary',reasons:['guide-spell-additional-repeat-unmodeled','first-spell-repeat-current-ready-unobserved']};
 const api=require('./sdk-end-turn').sdk(ctx),hero={trinkets:sources.map(s=>({cardId:s.cardId,tags:{[READY]:s.readyBefore}}))},
  casts=api.spellRepeat.getTavernSpellEffectRepeatCount({hero,source:hero,board:[],spellCardId:spell?.cardId,gameState:{allCards:{getCard:cardFor}}});
 return {status:'known',sources,extraCasts:casts-1};
}
function handles(e,ctx,sources){return (ctx.trinkets||[]).includes(e)&&sources.some(s=>s.cardId===e.cardId&&s.entityId===id(e));}
function inactiveDuringRecruit(e,ctx,cardFor){
 if(ctx.phase!=='recruit'||!(ctx.board||[]).includes(e)||!['BG34_922','BG34_922_G'].includes(e.cardId))return false;
 const c=cardFor(e.cardId),f=require('../data/card-catalog.json').records[e.cardId];
 return c?.id===e.cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&plain(c.text)===plain(f.printed.text)&&plain(c.text)===`在战斗中，你的法术会额外施放${e.cardId.endsWith('_G')?'2次':'一次'}。`;
}
function apply(ctx,sources){
 ctx.trinkets=(ctx.trinkets||[]).map(e=>{
  const s=sources.find(s=>s.entityId===id(e));return s?{...e,tags:{...e.tags,[s.readyTag]:s.readyAfter}}:e;
 });
}
function capture(e){
 const r=ready(e);return r&&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ?{ready:r.value,readyTag:r.tag,cardText:e.tags.CARDTEXT??e.cardText??null}:null;
}
function verify(s,a,b,owner){return s.cardId===ID&&s.owner===owner&&s.readyAfter===0
 &&s.extraCasts===(s.readyBefore>0?1:0)&&plain(s.ruleText)===plain(facts.printed.text)
 &&[a,b].every(e=>e?.id===s.entityId&&e.cardId===ID&&e.controller===owner&&e.zone==='PLAY'&&e.cardType==='BATTLEGROUND_TRINKET'
  &&e.firstSpellRepeatState&&(e.firstSpellRepeatState.cardText==null||plain(e.firstSpellRepeatState.cardText)===plain(s.ruleText)))
 &&a.firstSpellRepeatState.ready===s.readyBefore&&b.firstSpellRepeatState.ready===s.readyAfter;}
module.exports={inspect,handles,inactiveDuringRecruit,apply,capture,verify,prepareNextRecruit};
