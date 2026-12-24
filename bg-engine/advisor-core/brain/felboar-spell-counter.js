'use strict';
// The countdown runs after each spell. The shared shop consumer owns the
// meal and its stat callbacks when a current outcome is represented.
const slots=require('../data/current-script-slots');
const IDS=new Set(['BG28_633','BG28_633_G']);
const MEAL_BOUNDARY='felboar-consumed-target-unobserved';
const deferredPrefix=result=>result.knownPrefix===true&&(result.castCount??1)===1
 &&result.reasons?.length===1&&result.reasons[0]===MEAL_BOUNDARY;
const DEITY_CAST_IDS=new Set(['BG36_108','BG36_108_G','BG36_111','BG36_111_G']);
const HOOKTAIL_IDS=new Set(['BG27_005','BG27_005_G']);
const integer=n=>Number.isSafeInteger(n)&&n>0;
const template=id=>'在你施放{1}个法术后，吞食酒馆中的一个随从，获得其'+(id==='BG28_633_G'?'双倍':'')+'属性值。<i>（还剩{0}个！）</i>';
const dbf=id=>id==='BG28_633_G'?110665:110664;
const {consumedAttachment}=require('./consume-attachment');
// The frozen card definition has 3, while current solo logs also expose 4.
const supportedThreshold=n=>n===3||n===4;
function countdown(unit,{advisory=false}={}){
 const remaining=slots.read(unit,1).value,threshold=advisory&&!Object.hasOwn(unit.tags??{},'TAG_SCRIPT_DATA_NUM_2')
  ?3:slots.read(unit,2).value;
 return supportedThreshold(threshold)&&integer(remaining)&&remaining<=threshold?{remaining,threshold}:null;
}
function mergedCountdown(origins){
 if(!origins.every(unit=>unit.cardId==='BG28_633'))return {};
 const counters=origins.map(unit=>countdown(unit)),threshold=counters[0]?.threshold;
 if(!threshold||counters.some(counter=>counter?.threshold!==threshold))return {};
 const values=counters.map(counter=>counter.remaining),progressed=values.filter(n=>n<threshold);
 // The observed merge keeps the sole progressed copy through two untouched copies.
 if(progressed.length>1&&!values.every(n=>n===values[0]))return {};
 return {TAG_SCRIPT_DATA_NUM_1:progressed[0]??threshold,TAG_SCRIPT_DATA_NUM_2:threshold};
}
function renderedCountdown(id,remaining,threshold){return template(id).replace('{1}',String(threshold)).replace('{0}',String(remaining));}
function textMatches(text,id,remaining,threshold){return text==null||text===template(id)||text===renderedCountdown(id,remaining,threshold);}
function projectCountdown(unit,source){
 const {cardId,beforeRemaining,afterRemaining,threshold}=source;
 const before=renderedCountdown(cardId,beforeRemaining,threshold),after=renderedCountdown(cardId,afterRemaining,threshold);
 const tags={...unit.tags,TAG_SCRIPT_DATA_NUM_1:afterRemaining};
 if(tags.CARDTEXT===before)tags.CARDTEXT=after;
 return {...unit,tags,scriptDataNum1:afterRemaining,...(unit.cardText===before?{cardText:after}:{})};
}
function inspect(unit,cardFor,owner,spellSource,{deferTargets=null,resolveMeal=false}={}){
 const fail=reason=>({status:'observation-boundary',reasons:[reason]});
 const id=unit?.cardId,c=cardFor(id),t=unit?.tags||{};
 if(!IDS.has(id)||c?.id!==id||c.dbfId!==dbf(id)||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==template(id)
  ||c.tags?.CARDTEXT!=null&&c.tags.CARDTEXT!==template(id)
  ||Array.from({length:6},(_,i)=>i+1).some(n=>{
   const key='TAG_SCRIPT_DATA_NUM_'+n,expected=n<=2?3:null;
   return (c.scriptNums?.[n-1]??c.tags?.[key]??null)!==expected||c.tags?.[key]!=null&&c.tags[key]!==expected;
  }))return fail('felboar-definition-unbound');
 const counter=countdown(unit);
 if(!integer(owner)||t.CONTROLLER!==owner||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'
  ||t.SILENCED||t.DORMANT||unit.silenced||unit.dormant||!integer(unit.id??unit.entityId)
  ||!['ordinary','tavern'].includes(spellSource)||!counter
  ||!slots.unused(unit,3)
  ||[1,2].some(n=>Object.hasOwn(unit,'scriptDataNum'+n)&&unit['scriptDataNum'+n]!==t['TAG_SCRIPT_DATA_NUM_'+n])
  ||!textMatches(t.CARDTEXT,id,counter.remaining,counter.threshold)
  ||!textMatches(unit.cardText,id,counter.remaining,counter.threshold))return fail('felboar-current-counter-unbound');
 const {remaining,threshold}=counter;
 const shopTargets=remaining===1&&!resolveMeal?deferTargets?.():null;
 if(remaining===1&&!resolveMeal&&!shopTargets?.length)return fail('felboar-consume-requires-observation');
 return {status:'known',source:{family:'felboar-countdown',entityId:unit.id??unit.entityId,cardId:id,dbfId:dbf(id),owner,
  ruleText:template(id),threshold,beforeRemaining:remaining,afterRemaining:remaining===1?threshold:remaining-1,casts:1,
  ...(remaining===1?resolveMeal?{nativeMealPending:spellSource}:{deferredMeals:[shopTargets]}:{})}};
}
// Corrosion's board grants and these Deity callbacks are independent of
// which tavern minion disappears. A consume listener or a second unknown
// meal needs its own full projection before another cast can be evaluated.
function independentBoardCast(state,cardFor,callbacks){
 if(callbacks.some(e=>!IDS.has(e.cardId)&&!DEITY_CAST_IDS.has(e.cardId)&&!HOOKTAIL_IDS.has(e.cardId)))return false;
 const listeners=[...state.board,...state.trinkets||[],...state.questRewardEntities||[]];
 return !listeners.some(e=>!IDS.has(e.cardId)&&/吞食|吞噬/.test(cardFor(e.cardId)?.text||''));
}
function deferrableShop(state,cardFor,callbacks){
 if(state.flags?.deferredFelboarMeal||!independentBoardCast(state,cardFor,callbacks))return null;
 return (state.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY'&&e.tags.CONTROLLER===state.botPlayerId)
  .map(e=>({entityId:e.id??e.entityId,cardId:e.cardId}));
}
function apply(result,sources,{cards,random,forecastBudget}={}){
 if(!sources.length)return result;
 let state=result.nextState;
 const resolved=[],consumeEvents=[],unpriced=[];
 for(const source of sources){
  const {nativeMealPending,...counter}=source;
  if(!nativeMealPending){resolved.push(counter);continue;}
  const draft=require('./state-semantics').makeSearchState(state,{shareLiveObservations:true}),
   unit=draft.board.find(e=>(e.id??e.entityId)===source.entityId);
  const native=require('./sdk-end-turn').project(draft,unit,{cards,random,forecastBudget,projectedOrder:true,
   primaryConsume:{felboarSpellSource:nativeMealPending}});
  if(native.status==='random-branch')return native;
  if(native.status!=='modeled')return {status:'observation-boundary',reasons:[native.reason]};
  const remaining=new Set(draft.shop.map(e=>e.id)),meal=state.shop.find(e=>!remaining.has(e.id));
  resolved.push({...counter,completedResets:1,...(meal?{consumedMeals:[{entityId:meal.id,cardId:meal.cardId}]}:{})});
  consumeEvents.push(...native.events.map(e=>({...e,trigger:'felboar-shop-consume'})));
  unpriced.push(...native.unpriced||[]);
  state=draft;
 }
 const byId=new Map(resolved.map(s=>[s.entityId,s]));
 const deferred=resolved.some(s=>s.deferredMeals?.length);
 return {...result,...(unpriced.length?{status:'observation-boundary',knownPrefix:true,reasons:[...(result.reasons||[]),...unpriced]}:{}),
  felboarSources:resolved,nextState:{...state,board:state.board.map(e=>{
  const s=byId.get(e.id??e.entityId);return s?projectCountdown(e,s):e;
 }),...(deferred?{flags:{...state.flags,deferredFelboarMeal:true}}:{})},events:[...result.events,...consumeEvents,...resolved.map(s=>({kind:'felboar-countdown',targetId:s.entityId,sourceEntityId:s.entityId,sourceCardId:s.cardId,
  before:s.beforeRemaining,after:s.afterRemaining,attack:0,health:0}))]};
}
function merge(first,next){
 return {...first,afterRemaining:next.afterRemaining,casts:first.casts+next.casts,
  ...(next.completedResets?{completedResets:(first.completedResets||0)+next.completedResets}:{}),
  ...(next.consumedMeals?{consumedMeals:[...first.consumedMeals||[],...next.consumedMeals]}:{}),
  ...(next.deferredMeals?{deferredMeals:[...first.deferredMeals||[],...next.deferredMeals]}:{})};
}
function verify(source,before,after,owner,casts){
 if(source?.family!=='felboar-countdown'||!IDS.has(source.cardId)||source.dbfId!==dbf(source.cardId)
  ||source.ruleText!==template(source.cardId)||source.owner!==owner||!supportedThreshold(source.threshold)
  ||!integer(source.casts)||source.casts!==casts||!integer(source.beforeRemaining)||source.beforeRemaining>source.threshold
  ||source.beforeRemaining-source.casts+source.threshold*((source.deferredMeals?.length||0)+(source.completedResets||0))!==source.afterRemaining
  ||!integer(source.afterRemaining)||source.afterRemaining>source.threshold)return false;
 for(const [row,remaining] of [[before,source.beforeRemaining],[after,source.afterRemaining]]){
  if(!row||row.id!==source.entityId||row.cardId!==source.cardId||row.controller!==owner||row.zone!=='PLAY'
   ||row.cardType!=='MINION'||row.silenced||row.dormant||!textMatches(row.cardText,source.cardId,remaining,source.threshold)
   ||slots.captured(row,1)!==remaining||slots.captured(row,2)!==source.threshold
   ||!slots.unusedCaptured(row,3))return false;
 }
 return true;
}
function captureMeals(state,entries){
 const ids=new Set(entries.flatMap(e=>(e.source.deferredMeals||[]).flat().map(row=>row.entityId)));
 const ledger=state.parser.lifeResourceLedger?.();
 return {line:state.parser.lineNumber,shopOwner:state.botPlayer?.()?.playerId,
  streamId:ledger?.streamId,epoch:ledger?.epoch,frames:structuredClone((ledger?.identityFrames||[])
   .filter(f=>f.felboarMeal||f.felboarMealRoot)),
  rows:[...ids].map(id=>state.entities.get(id)).filter(Boolean).map(e=>({
  id:e.id,cardId:e.cardId,zone:e.tags.ZONE,transitions:e.zoneTransitions||[],
 }))};
}
function verifyMeals(sources,action,before,after){
 const p=before.felboarMealProof,q=after.felboarMealProof;
 if(!p||!q||p.streamId!==q.streamId||p.epoch!==q.epoch||p.shopOwner!==q.shopOwner)return null;
 const closed=q.frames.filter(f=>f.completed&&f.channel==='PowerTaskList'&&f.completedAtSource?.channel==='PowerTaskList'
  &&f.line>p.line&&f.completedAtSource.line<=q.line);
 const root=closed.find(f=>f.felboarMealRoot&&f.type==='PLAY'&&f.entityId===action.entityId
  &&f.cardId===action.cardId&&f.owner===before.entity.controller
  &&(action.subOptionIndex==null||f.subOption===action.subOptionIndex));
 if(!root)return null;
 const rows=[];
 for(const source of sources){
  const triggers=closed.filter(f=>f.felboarMeal&&f.entityId===source.entityId&&f.cardId===source.cardId
   &&f.owner===source.owner&&f.parents.some(parent=>parent.frameId===root.frameId));
  if(triggers.length!==source.deferredMeals.length)return null;
  for(const [index,frame] of triggers.entries()){
   const meal=frame.felboarMeal,[target]=meal.departures;
   if(meal.remaining.length!==2||meal.remaining[0]!==0||meal.remaining[1]!==source.threshold
    ||meal.threshold!==source.threshold||meal.departures.length!==1||target.owner!==p.shopOwner
    ||!source.deferredMeals[index].some(r=>r.entityId===target.entityId&&r.cardId===target.cardId)
    ||!p.rows.some(r=>r.id===target.entityId&&r.cardId===target.cardId&&r.zone==='PLAY')
    ||!q.rows.some(r=>r.id===target.entityId&&r.cardId===target.cardId&&r.zone==='REMOVEDFROMGAME'))return null;
   const factor=source.cardId==='BG28_633_G'?2:1,
    attack=(meal.after.attack??meal.before.attack)-meal.before.attack,
    health=(meal.after.health??meal.before.health)-meal.before.health;
   if(![target.attack,target.health].every(Number.isSafeInteger)||attack!==factor*target.attack||health!==factor*target.health)return null;
   const attachment=consumedAttachment(meal,attack,health);
   if(!attachment)return null;
   rows.push({sourceEntityId:source.entityId,mealEntityId:target.entityId,mealCardId:target.cardId,
    mealAttack:target.attack,mealHealth:target.health,attack,health,resetTo:meal.threshold,attachment});
  }
 }
 return {status:'confirmed',sourceEntityId:action.entityId,meals:rows};
}
function observedMeals(source,action,before,after){
 const p=before.felboarMealProof,q=after.felboarMealProof,used=new Set();
 if(!p||!q)return null;
 for(const targets of source.deferredMeals){
  const meal=targets.find(({entityId,cardId})=>!used.has(entityId)&&p.rows.some(e=>e.id===entityId&&e.cardId===cardId&&e.zone==='PLAY')
   &&q.rows.some(e=>e.id===entityId&&e.cardId===cardId&&e.zone!=='PLAY'&&e.transitions.some(z=>
    z.channel==='PowerTaskList'&&z.line>p.line&&z.line<=q.line&&z.from==='PLAY'&&z.to==='REMOVEDFROMGAME'
    &&z.causes?.some(f=>f.type==='TRIGGER'&&f.entityId===source.entityId&&f.cardId===source.cardId&&f.owner===source.owner)
    &&z.causes.some(f=>f.type==='POWER'&&f.entityId===action.entityId&&f.targetId===action.target&&f.owner===source.owner))));
  if(!meal)return null;
  used.add(meal.entityId);
 }
 return used;
}
function verifyAction(action,before,after){
 const expected=action.spellCastCounterExpected,old=before?.entity,current=after?.entity;
 if(expected?.schemaVersion!==1||action.kind!=='play'||expected.sourceEntityId!==action.entityId
  ||expected.sourceCardId!==action.cardId||!integer(expected.casts)||!expected.sources?.length
  ||old?.id!==action.entityId||old.cardId!==action.cardId||old.zone!=='HAND'
  ||!['SPELL','BATTLEGROUND_SPELL'].includes(old.cardType)||!integer(old.controller)||current?.zone==='HAND'
  ||current&&(current.id!==old.id||current.cardId!==old.cardId||current.controller!==old.controller)
  ||new Set(expected.sources.map(s=>s.entityId)).size!==expected.sources.length
  ||!require('./spell-runtime-context').receiptMatches(expected.context,before,after))return false;
 return expected.sources.every(s=>verify(s,before.spellCastCounterSources?.find(e=>e?.id===s.entityId),
  after.spellCastCounterSources?.find(e=>e?.id===s.entityId),old.controller,expected.casts));
}
module.exports={IDS,MEAL_BOUNDARY,deferredPrefix,countdown,mergedCountdown,inspect,independentBoardCast,deferrableShop,apply,projectCountdown,merge,verify,verifyAction,captureMeals,verifyMeals,observedMeals};
