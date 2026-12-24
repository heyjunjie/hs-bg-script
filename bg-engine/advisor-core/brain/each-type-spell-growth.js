'use strict';
// Current recruit binding over the frozen Nalaa callbacks and the existing
// distinct-type selector. No independent recipient or stat-growth engine.
const IDS=new Set(['BG28_551','BG28_551_G','BG34_Giant_205','BG34_Giant_205_G']),
 catalog=require('../data/card-catalog.json').records,slots=require('../data/current-script-slots'),
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId;
const textMatches=(text,template,a,h)=>text==null||[template,template.replaceAll('{0}',String(a)).replaceAll('{1}',String(h))].includes(text);
function portrait(ctx,cardFor){
 const rows=(ctx.trinkets||[]).filter(e=>e.cardId==='BG30_MagicItem_944');
 return rows.map(e=>{const c=cardFor(e.cardId),f=catalog[e.cardId],a=slots.read(e,1).value,h=slots.read(e,2).value;
  return c?.dbfId===f?.identity.dbfId&&c.text===f.printed.templateText&&e.tags?.CONTROLLER===ctx.playerId
   &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET'&&[a,h].every(integer)
   &&textMatches(e.tags.CARDTEXT,c.text,a,h)&&textMatches(e.cardText,c.text,a,h)
   ?{family:'each-type-cast-portrait',entityId:id(e),cardId:e.cardId,dbfId:c.dbfId,owner:ctx.playerId,ruleText:c.text,
     parameters:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h},attack:a,health:h}:null;});
}
function inspect(ctx,e,cardFor){
 if(!IDS.has(e?.cardId))return null;
 const c=cardFor(e.cardId),f=catalog[e.cardId],t=e.tags||{},a=slots.read(e,1).value,h=slots.read(e,2).value,
  activity=require('../data/current-activity');
 if(c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'||![a,h].every(integer)
  ||!require('../data/current-script-slots').unused(e,3)
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||!textMatches(t.CARDTEXT,c.text,a,h)||!textMatches(e.cardText,c.text,a,h))return null;
 const portraits=e.cardId.startsWith('BG28_551')?portrait(ctx,cardFor):[];if(portraits.some(p=>!p))return null;
 return {family:'each-type-cast-engine',entityId:id(e),cardId:e.cardId,dbfId:c.dbfId,owner:ctx.playerId,ruleText:c.text,
  parameters:{TAG_SCRIPT_DATA_NUM_1:a,TAG_SCRIPT_DATA_NUM_2:h},
  attack:a+portraits.reduce((n,p)=>n+p.attack,0),health:h+portraits.reduce((n,p)=>n+p.health,0),portraits};
}
function project(ctx,source,cardFor,{cards=null,scenarioPicker=null}={}){
 const fail=reason=>({status:'observation-boundary',reason}),unit=ctx.board.find(e=>id(e)===source.entityId),bound=unit&&inspect(ctx,unit,cardFor);
 if(!bound||!require('node:util').isDeepStrictEqual(bound,source))return fail('each-type-cast-current-source-unbound');
 const rows=require('./tribal-primary-spells').recipients(ctx,cardFor),choice=rows&&require('../data/tribal-selection').representativeSets(rows);
 if(!choice?.sets.length)return fail('each-type-cast-current-types-unobserved');
 const selection={sourceEntityId:source.entityId,sourceCardId:source.cardId,sets:choice.sets,
  guaranteed:choice.sets[0].filter(e=>choice.sets.every(s=>s.includes(e))),roster:rows},
  index=scenarioPicker?scenarioPicker(choice.sets.length):null;
 if(index!=null&&(!Number.isInteger(index)||!choice.sets[index]))return fail('each-type-cast-scenario-invalid');
 const draft=require('./state-semantics').makeSearchState(ctx),sdkSource=draft.board.find(e=>id(e)===source.entityId),
  beforeHand=JSON.stringify(draft.hand),r=require('./sdk-end-turn').project(draft,sdkSource,{
   cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),projectedOrder:true,
   spellCast:{targetId:null,currentEachType:true,pair:[source.attack,source.health],typeSelectionIndex:index}});
 if(r.status!=='modeled')return fail(r.reason||'each-type-cast-sdk-unmodeled');
 const uncertain=choice.sets.length>1&&index==null||beforeHand!==JSON.stringify(draft.hand)||!!r.unpriced?.length;
 return {status:'modeled',nextState:draft,selection,uncertain,
  events:r.events.map(e=>({...e,sourceEntityId:source.entityId,sourceCardId:source.cardId,trigger:'sdk-each-type-cast'})),
  implementation:r.implementation};
}
function verify(source,before,after){
 const f=catalog[source.cardId],portraitSource=source.family==='each-type-cast-portrait',p=source.parameters;
 if(!f||(!portraitSource&&!IDS.has(source.cardId))||portraitSource&&source.cardId!=='BG30_MagicItem_944'
  ||source.dbfId!==f.identity.dbfId||source.ruleText!==f.printed.templateText)return false;
 return [before,after].every(e=>e&&e.id===source.entityId&&e.cardId===source.cardId&&e.controller===source.owner
  &&e.zone==='PLAY'&&e.cardType===(portraitSource?'BATTLEGROUND_TRINKET':'MINION')&&!e.silenced&&!e.dormant
  &&[1,2].every(n=>integer(p?.['TAG_SCRIPT_DATA_NUM_'+n])&&slots.captured(e,n)===p['TAG_SCRIPT_DATA_NUM_'+n])
  &&(portraitSource||slots.unusedCaptured(e,3))&&textMatches(e.cardText,source.ruleText,p.TAG_SCRIPT_DATA_NUM_1,p.TAG_SCRIPT_DATA_NUM_2));
}
function outcomes(action,node,forecast){
 const first=forecast(node),selections=first?.eachTypeSelections;
 if(!selections?.some(s=>s.sets.length>1)||first.reasons?.some(r=>!['each-type-cast-selection-or-secondary-requires-observation','conditional-next-turn-outcome-unobserved'].includes(r)))return null;
 const repeat=first.requestedCastCount??first.castCount??1,
  count=Math.pow(selections.reduce((n,s)=>n*s.sets.length,1),repeat);
 return {scope:'admissible-not-probabilistic',expectedCount:Number.isSafeInteger(count)?count:2049,outcomeAt:index=>{
  let remaining=index;const result=forecast(node,size=>{const pick=remaining%size;remaining=Math.floor(remaining/size);return pick;});
  if(!result?.nextState||result.reasons?.some(r=>r!=='conditional-next-turn-outcome-unobserved'))return null;
  const state=require('./state-semantics').makeSearchState(result.nextState);state.hand=state.hand.filter(e=>id(e)!==action.entityId);return state;
 }};
}
module.exports={IDS,inspect,portrait,project,verify,outcomes};
