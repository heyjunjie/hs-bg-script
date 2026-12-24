'use strict';
// These native global-counter listeners change stored trigger parameters,
// not current minion bodies. Only the delta is probed; unknown history stays
// unknown, and the existing cast transition owns the real counter update.
const IDS=new Set(['BG32_822','BG32_822_G','BG36_318','BG36_318_G']),
 facts=require('../data/card-catalog.json').records,slots=require('../data/current-script-slots'),
 current=require('../data/current-visible-state'),activity=require('../data/current-activity');
const SOURCE='7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299',
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
let _tribal,_sts,_mc,_ps;
const tribalMod=()=>_tribal??(_tribal=require('./tribal-battlecry'));
const stsMod=()=>_sts??(_sts=require('./spell-trigger-source'));
const mcMod=()=>_mc??(_mc=require('./minion-copy'));
const psMod=()=>_ps??(_ps=require('./planning-state'));
const SEASON_15_HISTORY_DEATHRATTLES=new Set(['BG37_330','BG37_330_G','BG34_Giant_325','BG34_Giant_325_G']);
const ambitiousRecruitIds=new Set(['BG37_864','BG37_864_G']);
function counterOnlySource(cardId,cardFor){
 if(IDS.has(cardId)||tribalMod().castTargetRules[cardId]||ambitiousRecruitIds.has(cardId))return true;
 if(!SEASON_15_HISTORY_DEATHRATTLES.has(cardId))return false;
 const {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data'),card=cardFor(cardId);
 const fixed=seasonCardData(SEASON_15_BUILD).card(cardId);
 // These deathrattles read the registered owner cast history on death.
 return card?.clientBuild===SEASON_15_BUILD&&card.dbfId===fixed.dbfId&&card.text===fixed.text;
}
function markCastTargets(state){
 const rules=tribalMod().castTargetRules;
 const ids=[...(state.board||[]),...(state.hand||[])].filter(e=>(rules[e.cardId]||ambitiousRecruitIds.has(e.cardId))
  &&!e.tags?.SILENCED&&!e.tags?.DORMANT).map(id);
 return ids.length?{...state,flags:{...state.flags,castBattlecryParametersRequireObservation:
  [...new Set([...(state.flags?.castBattlecryParametersRequireObservation||[]),...ids])]}}:state;
}
function definition(cardId,cardFor){
 const c=cardFor(cardId),f=facts[cardId];
 return f&&c?.id===cardId&&c.dbfId===f.identity.dbfId&&c.type==='Minion'&&c.set==='Battlegrounds'
  &&c.text===(f.printed.templateText??f.printed.text)
  &&f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)?c:null;
}
function originalHistoryRequired(cardId){return cardId==='BG36_318'||cardId==='BG36_318_G';}
function originalParameters(cardId,cards,count){
 if(!IDS.has(cardId)||cards?.cardsSource?.immutable!==true
  ||cards.cardsSource.sha256!==SOURCE||!definition(cardId,id=>cards.getCard(id,false)))return null;
 const parameters=Array.from({length:6},(_,i)=>facts[cardId].printed.scriptSlots[i]??null);
 if(originalHistoryRequired(cardId))for(let i=0;i<2;i++)parameters[i]=integer(count)?parameters[i]*(count+1):null;
 return parameters;
}
function inspect(entity,owner,cardFor,{shopOwner=null}={}){
 const cid=entity?.cardId,c=definition(cid,cardFor),f=facts[cid],pair=[slots.read(entity,1).value,slots.read(entity,2).value],
  turnRule=tribalMod().castTargetRules[cid],converter=originalHistoryRequired(cid),
  zones=shopOwner===null&&(turnRule||converter)?['PLAY','HAND']:['PLAY'];
 if(!IDS.has(cid)&&!turnRule||!c
  ||shopOwner!==null&&(!converter||!integer(shopOwner)||shopOwner===0||shopOwner===owner)
  ||!(current.visible(entity,{types:['MINION'],zones})||mcMod().isCopiedProjection(entity)
    ||psMod().isGeneratedProjection(entity))
  ||entity.tags.CARDTYPE!=='MINION'||!zones.includes(entity.tags.ZONE)||entity.tags.CONTROLLER!==(shopOwner??owner)
  ||['SILENCED','DORMANT'].some(k=>activity.read(entity,k).value!==false)
  ||!pair.every(integer)||!slots.unused(entity,3))return null;
 const rendered=c.text.replaceAll('{0}',String(pair[0])).replaceAll('{1}',String(pair[1]));
 if([entity.tags.CARDTEXT,entity.cardText].some(t=>t!=null&&t!==c.text&&t!==rendered))return null;
 return {family:'tavern-cast-parameters',entityId:id(entity),cardId:cid,owner,zone:entity.tags.ZONE,before:pair,ruleText:c.text,
  ...(shopOwner===null?{}:{shopOwner}),
  ...(turnRule?{perCast:f.printed.scriptSlots.slice(0,2)}:{})};
}
function apply(result,spell,cardFor,{cards=null,allowKnownPrefix=false}={}){
 if(!result.nextState||result.status!=='deterministic'&&!(allowKnownPrefix&&result.knownPrefix===true)
  ||stsMod().spellTriggerSource(spell,cardFor)!=='tavern')return result;
 let state=result.nextState;
 const stale=new Set(state.flags?.castBattlecryParametersRequireObservation||[]);
 // Advance a known current amount by this one cast. An earlier unknown
 // reset remains unknown; it cannot be repaired by adding a known delta.
 state=markCastTargets(state);result={...result,nextState:state};
 const shopOwner=state.botPlayerId??null,
  owned=[...(state.board||[]).filter(e=>IDS.has(e.cardId)),...(state.hand||[]).filter(e=>originalHistoryRequired(e.cardId))],
  shop=(state.shop||[]).filter(e=>originalHistoryRequired(e.cardId)&&shopOwner!==null&&e.tags.CONTROLLER===shopOwner),
  active=e=>!e.tags?.SILENCED&&!e.tags?.DORMANT,
  equipped=[...owned.filter(active).map(e=>[e,null]),...shop.filter(active).map(e=>[e,shopOwner])],
  bound=equipped.map(([e,shopOwner])=>inspect(e,state.playerId,cardFor,{shopOwner})).filter(Boolean);
 if(bound.length!==equipped.length)result={...result,status:'observation-boundary',knownPrefix:true,
  reasons:[...(result.reasons||[]),'tavern-cast-stored-parameters-unobserved']};
 const rules=tribalMod().castTargetRules;
 const turnSources=[...(state.board||[]),...(state.hand||[])].filter(e=>rules[e.cardId]
  &&!stale.has(id(e))).map(e=>inspect(e,state.playerId,cardFor)).filter(Boolean);
 if(!bound.length&&!turnSources.length)return result;
 const api=require('./sdk-end-turn').sdk(cards??state),allCards=cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),
  board=bound.map(s=>({entityId:s.entityId,cardId:s.cardId,scriptDataNum1:s.before[0],scriptDataNum2:s.before[1],
   friendly:true,silenced:false,dormant:false,cardText:s.ruleText,enchantments:[],
   ...(originalHistoryRequired(s.cardId)?{deityEventObservedPair:s.before.slice()}:{})})),
  hero={friendly:true,globalInfo:{TavernSpellsCastThisGame:0}};
 const copies=mcMod();
 api.globalInfoHelpers.updateTavernSpellsCastThisGame(hero,board,hero,1,{allCards,phase:'recruit',
  recruitCurrentDeitySources:owned.filter(e=>copies.historyCopySource(e,state.playerId)
   ||copies.originalParameterSource(e,state.playerId,allCards))});
 const sources=[...bound.map((s,i)=>({...s,casts:1,after:[board[i].scriptDataNum1,board[i].scriptDataNum2]})),
  ...turnSources.map(s=>({...s,casts:1,after:s.before.map((value,i)=>value+s.perCast[i])}))],
  draft=require('./state-semantics').makeSearchState(state);
 for(const zone of ['board','hand','shop'])draft[zone]=draft[zone].map(e=>{
  const source=sources.find(s=>s.entityId===id(e));if(!source)return e;
  const text=source.ruleText.replaceAll('{0}',String(source.after[0])).replaceAll('{1}',String(source.after[1]));
  const changes={1:source.after[0],2:source.after[1]},
   event={type:'tavern-spell-counter-updated',before:source.before,after:source.after},
   projected=copies.advanceCopiedParameters(e,{...e,scriptDataNum1:source.after[0],scriptDataNum2:source.after[1],
    ...(e.cardText!=null?{cardText:e.cardText===source.ruleText?source.ruleText:text}:{}),tags:{...e.tags,
     TAG_SCRIPT_DATA_NUM_1:source.after[0],TAG_SCRIPT_DATA_NUM_2:source.after[1],
     ...(e.tags.CARDTEXT!=null?{CARDTEXT:e.tags.CARDTEXT===source.ruleText?source.ruleText:text}:{})}},changes,event);
  return copies.advanceOriginalParameters(e,projected,changes,event,allCards);
 });
 const advanced=new Set(turnSources.map(s=>s.entityId));
 if(advanced.size)draft.flags={...draft.flags,castBattlecryParametersRequireObservation:
  (draft.flags.castBattlecryParametersRequireObservation||[]).filter(entityId=>!advanced.has(entityId))};
 return {...result,nextState:draft,spellParameterSources:sources,events:[...result.events,...sources.map(s=>({
  kind:'stored-cast-parameters',sourceEntityId:s.entityId,sourceCardId:s.cardId,before:s.before,after:s.after,
  trigger:'tavern-spell-counter-updated',actualGainConfirmed:false}))]};
}
function verify(source,a,b,owner){
 const shopOwner=source.shopOwner??null;
 return source.family==='tavern-cast-parameters'&&(IDS.has(source.cardId)||require('./tribal-battlecry').castTargetRules[source.cardId])&&source.owner===owner
  &&(shopOwner===null||originalHistoryRequired(source.cardId)&&shopOwner!==owner)
  &&[a,b].every(e=>e?.id===source.entityId&&e.cardId===source.cardId&&e.controller===(shopOwner??owner)
   &&(shopOwner===null||e.tavernParameterShopOwner===shopOwner)
   &&e.zone===(source.zone??'PLAY')&&e.cardType==='MINION'&&!e.silenced&&!e.dormant)
  &&[1,2].every((n,i)=>slots.captured(a,n)===source.before[i]&&slots.captured(b,n)===source.after[i]);
}
function merge(first,last){
 return {...first,after:last.after,casts:first.casts+last.casts};
}
const DEATHRATTLE_QUALITY_IDS=new Set(['BG36_104','BG36_104_G']),DEATHRATTLE_HEALTH_KEY='TavernSpellHealthBuff';
function bindDeathrattleQuality(source,owner,cardFor){
 if(!DEATHRATTLE_QUALITY_IDS.has(source?.cardId)||!current.visible(source,{zones:['PLAY']})
  ||source.tags.CONTROLLER!==owner||activity.read(source,'SILENCED').value!==false
  ||activity.read(source,'DORMANT').value!==false)return null;
 const card=cardFor(source.cardId),f=facts[source.cardId],amount=slots.read(source,1).value;
 if(card?.id!==source.cardId||card.dbfId!==f.identity.dbfId||card.type!=='Minion'||card.set!=='Battlegrounds'
  ||card.text!==f.printed.templateText||!Number.isSafeInteger(amount)||amount<0)return null;
 const rendered=card.text.replaceAll('{0}',String(amount));
 if([source.tags.CARDTEXT,source.cardText].some(text=>text!=null&&text!==card.text&&text!==rendered))return null;
 return {amount};
}
const deathrattleQuality={IDS:DEATHRATTLE_QUALITY_IDS,healthKey:DEATHRATTLE_HEALTH_KEY,binding:bindDeathrattleQuality};
module.exports={IDS,originalParameters,originalHistoryRequired,inspect,apply,verify,merge,counterOnlySource,markCastTargets,deathrattleQuality};
