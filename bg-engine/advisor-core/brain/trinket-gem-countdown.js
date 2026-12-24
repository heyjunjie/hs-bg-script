'use strict';
// Current countdown/reset over the existing native gem and stat pipeline.
const IDS=new Set(['BG32_MagicItem_808','BG32_MagicItem_808t']),facts=require('../data/card-catalog.json').records,
 slots=require('../data/current-script-slots'),current=require('../data/current-visible-state'),
 id=e=>e?.id??e?.entityId,integer=n=>Number.isSafeInteger(n)&&n>=0;
function inspect(e,owner,cardFor){
 const cid=e?.cardId,c=IDS.has(cid)&&cardFor(cid),f=facts[cid],remaining=slots.read(e,1).value,threshold=slots.read(e,2).value;
 if(!c||c.dbfId!==f.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.text!==(f.printed.templateText??f.printed.text)||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==owner
  ||e.tags.SILENCED||e.tags.DORMANT||![remaining,threshold].every(integer)||!remaining||!threshold||!slots.unused(e,3))return null;
 const rendered=c.text.replaceAll('{0}',String(remaining)).replaceAll('{1}',String(threshold));
 if([e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==c.text&&t!==rendered))return null;
 return {family:'trinket-gem-countdown',rule:'gem-countdown',entityId:id(e),cardId:cid,owner,
  remainingBefore:remaining,threshold,gemsPerTarget:cid.endsWith('t')?2:1,text:c.text};
}
function project(state,source,{cards,random=null,skipNative=false}={}){
 const draft=require('./state-semantics').makeSearchState(state),actor=draft.trinkets.find(e=>id(e)===source.entityId),
  result=require('./sdk-end-turn').project(draft,actor,{cards,projectedOrder:true,random,
   primaryTavernSpell:{mode:'trinket-gem-countdown',remaining:source.remainingBefore,threshold:source.threshold}});
 if(result.status==='random-branch'&&!skipNative)return result;
 if(result.status!=='modeled')return {status:'observation-boundary',reason:result.reason??'trinket-gem-random-outcome-requires-observation'};
 const remainingAfter=slots.read(draft.trinkets.find(e=>id(e)===source.entityId),1).value;
 return {status:'modeled',nextState:draft,events:result.events,source:{...source,remainingAfter,casts:1},
  ...(source.remainingBefore===1?{bloodGemStats:structuredClone(state.bloodGemStats)}:{})};
}
function verify(s,a,b,owner){
 return s.family==='trinket-gem-countdown'&&IDS.has(s.cardId)&&s.owner===owner
  &&[a,b].every(e=>e?.id===s.entityId&&e.cardId===s.cardId&&e.controller===owner&&e.zone==='PLAY'
   &&e.cardType==='BATTLEGROUND_TRINKET'&&slots.captured(e,2)===s.threshold)
  &&slots.captured(a,1)===s.remainingBefore
  &&(s.counterOutcome==='unresolved-suffix'&&s.remainingAfter===null||slots.captured(b,1)===s.remainingAfter);
}
module.exports={IDS,inspect,project,verify};
