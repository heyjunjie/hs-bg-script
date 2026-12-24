'use strict';
// The pinned SDK owns the target/leftmost-hand selection and stat callbacks.
// This adapter binds its trigger scope and current source amounts.
const IDS=new Set(['BG36_703','BG36_703_G']),integer=n=>Number.isSafeInteger(n)&&n>=0;
const template='每当你对本随从施放法术，使你手牌中最左边的随从牌获得+{0}/+{1}。';
const services=new WeakMap();
function definition(e,cardFor){
 const c=e&&cardFor(e.cardId),f=e&&require('../data/card-catalog.json').records[e.cardId];
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.dbfId!==f?.identity.dbfId||c.text!==template
  ||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)!==n
   ||c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]!=null&&c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]!==n))return null;
 const a=e.tags?.TAG_SCRIPT_DATA_NUM_1,h=e.tags?.TAG_SCRIPT_DATA_NUM_2,
  rendered=template.replace('{0}',String(a)).replace('{1}',String(h));
 if([e.tags?.CARDTEXT,e.cardText].some(t=>t!=null&&t!==template&&t!==rendered))return null;
 return c;
}
function scope(e,targetId,cardFor){
 if(!IDS.has(e?.cardId)||!definition(e,cardFor))return null;
 return (e.id??e.entityId)===targetId;
}
function inspect(ctx,e,cardFor){
 const current=require('../data/current-visible-state'),activity=require('../data/current-activity'),slots=require('../data/current-script-slots');
 if(!definition(e,cardFor)||e.tags?.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'||e.tags.CONTROLLER!==ctx.playerId
  ||!current.visible(e,{zones:['PLAY']})||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false)return null;
 const a=slots.read(e,1).value,h=slots.read(e,2).value;
 if(![a,h].every(integer))return null;
 const hand=ctx.hand||[];
 if(hand.some(x=>!Number.isSafeInteger(x.tags?.ZONE_POSITION)||x.tags.ZONE_POSITION<1)
  ||new Set(hand.map(x=>x.tags.ZONE_POSITION)).size!==hand.length)return null;
 const minion=hand.slice().sort((x,y)=>x.tags.ZONE_POSITION-y.tags.ZONE_POSITION).find(x=>x.tags.CARDTYPE==='MINION');
 if(minion&&(!integer(minion.tags.ATK)||!integer(minion.tags.HEALTH)||minion.tags.HEALTH===0))return null;
 return {family:'targeted-spell-hand-growth',entityId:e.id,cardId:e.cardId,dbfId:cardFor(e.cardId).dbfId,
  owner:ctx.playerId,parameters:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h},
  recipientEntityId:minion?.id??null,recipientCardId:minion?.cardId??null};
}
function apply(state,e,cardFor,{cards=null}={}){
 const source=inspect(state,e,cardFor);if(!source)return {status:'observation-boundary',reason:'targeted-hand-growth-current-source-or-order-unobserved'};
 if(!cards){if(!services.has(cardFor))services.set(cardFor,{getCard:cardFor});cards=services.get(cardFor);}
 const working={...state,board:structuredClone(state.board),hand:structuredClone(state.hand),handMax:state.handMax??10};
 const result=require('./sdk-end-turn').project(working,working.board.find(x=>x.id===e.id),
  {cards,projectedOrder:true,spellCast:{targetId:e.id,pair:[source.parameters.TAG_SCRIPT_DATA_NUM_1,source.parameters.TAG_SCRIPT_DATA_NUM_2]}});
 if(result.status!=='modeled')return result;
 Object.assign(state,working);
 return {status:'known',events:result.events.map(r=>({...r,
  kind:r.kind??(r.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'),
  sourceEntityId:r.sourceEntityId??e.id,sourceCardId:r.sourceCardId??e.cardId,trigger:'sdk-targeted-spell-hand-growth'}))};
}
function verifySource(source,a,b,owner){
 const slots=require('../data/current-script-slots');
 return source.owner===owner&&[a,b].every(e=>e?.id===source.entityId&&e.cardId===source.cardId
  &&e.zone==='PLAY'&&e.cardType==='MINION'&&e.controller===owner&&!e.silenced&&!e.dormant
  &&slots.captured(e,1)===source.parameters.TAG_SCRIPT_DATA_NUM_1&&slots.captured(e,2)===source.parameters.TAG_SCRIPT_DATA_NUM_2
  &&(e.cardText==null||e.cardText===template||e.cardText===template.replace('{0}',String(source.parameters.TAG_SCRIPT_DATA_NUM_1)).replace('{1}',String(source.parameters.TAG_SCRIPT_DATA_NUM_2))));
}
module.exports={IDS,scope,inspect,apply,verifySource};
