'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
// Learned spells remain minion-generated casts. Reuse the original SDK
// Battlecry, finite-choice enumerator and the existing complete-turn bounds.
const {isDeepStrictEqual:equal}=require('node:util'),sdk=require('./sdk-end-turn'),
 runtime=require('./spell-runtime-context'),current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),catalog=require('../data/card-catalog.json').records,threshold=require('./threshold-keywords'),
 actors=require('./battlecry-replay-actor'),
 {cloneSharingLive,makeSearchState}=require('./state-semantics'),{fingerprint}=require('../shared/canonical');
const {SEASON_15_BUILD,seasonCardData}=require('../data/season-card-data');
const mycologist=()=>require('./season15/timewarp-mycologist');
const ID='BG33_890t',SPELLS=new Set(['BG28_845','BG28_888','BG28_886','BG33_817']),
 GLOBALS=['TavernSpellAttackBuff','TavernSpellHealthBuff'],integer=n=>Number.isSafeInteger(n)&&n>=0,
 dbfIds=new Map(Object.values(catalog).map(f=>[f.identity.dbfId,f.identity.cardId])),services=new WeakMap();
const season15=ctx=>ctx.mode==='solo'&&(ctx.clientBuild??ctx.game?.clientBuild)===SEASON_15_BUILD;
const coinSpells=new Set(['BG28_571','BG28_810','BG36_303','BG33_815']);
const supportsSpell=(ctx,id)=>SPELLS.has(id)&&(id!=='BG33_817'||season15(ctx));
const supportsDeployment=(ctx,id)=>supportsSpell(ctx,id)||season15(ctx)&&coinSpells.has(id);
const learnedObservation=(ctx,row)=>season15(ctx)?mycologist().learnedDbfId(row):_reqDataCurrentScriptSlots().read(row,1).value;
function service(cards){
 if(!services.has(cards)){
  const result=Object.create(cards);
  result.getCard=(id,...rest)=>cards.getCard(typeof id==='number'?dbfIds.get(id):id,...rest);
  services.set(cards,result);
 }return services.get(cards);
}
function thresholdState(e,ctx){return threshold.IDS.has(e.cardId)?{
 threshold:threshold.knownState(threshold.inspect(e,ctx)),thresholdCompleted:!!threshold.completionMarker(e,ctx)}:{};}
function frame(ctx,thresholdIds=[]){
 return Object.fromEntries(['board','hand','shop'].map(zone=>[zone,(ctx[zone]||[]).map(e=>({
 entityId:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,position:zone==='board'?e.tags.ZONE_POSITION:null,
 attack:Number.isSafeInteger(e.tags.ATK)?e.tags.ATK:null,health:Number.isSafeInteger(e.tags.HEALTH)?e.tags.HEALTH:null,
 ...(thresholdIds.includes(e.id)?{...thresholdState(e,ctx),divineShield:!!e.tags.DIVINE_SHIELD,
  damage:Number.isSafeInteger(e.tags.DAMAGE)?e.tags.DAMAGE:null}:{})}))]));}
function binding(ctx,entityId,cardFor,{zone='HAND',actor=null,requireStamp=true}={}){
 const replayActor=actor?{kind:actors.actionKind(actor.cardId),...actor}:null;
 const records=season15(ctx)?seasonCardData(SEASON_15_BUILD).catalog.records:catalog;
 const e=(zone==='PLAY'?ctx.board:ctx.hand)?.find(e=>e.id===entityId&&e.cardId===ID),c=e&&cardFor(ID),f=records[ID],
  learned=e&&learnedObservation(ctx,e),
  spellId=dbfIds.get(learned),spell=spellId&&cardFor(spellId),
  context=runtime.stamp(ctx);
 if((requireStamp&&!context)||!e||!supportsDeployment(ctx,spellId)||!current.visible(e,{types:['MINION'],zones:[zone]})||e.tags.CONTROLLER!==ctx.playerId
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false
  ||c?.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==f.printed.templateText
  ||[2,3,4,5,6].some(n=>e.tags['TAG_SCRIPT_DATA_NUM_'+n]!=null)
  ||spell?.id!==spellId||spell.dbfId!==learned||spell.type!=='Battleground_spell'||spell.set!=='Battlegrounds'
  ||spell.text!==records[spellId].printed.templateText
  ||![e.tags.CARDTEXT,e.cardText].every(t=>t==null||[c.text,c.text.replace('{0}',spell.name)].includes(t)))return null;
 const rows=[...ctx.board,...ctx.hand,...ctx.shop];
 if(spellId==='BG33_817'&&[...ctx.board,e].some(row=>!require('../data/current-bonus-keywords')
  .knowledge(row,SEASON_15_BUILD).divineShield))return null;
 if(rows.some(e=>e.tags.CARDTYPE==='MINION'&&(![e.tags.ATK,e.tags.HEALTH].every(integer)||!e.tags.HEALTH
  ||!Array.isArray(e.enchantments)||!require('../data/current-effective-races').read(e,ctx,cardFor))))return null;
 const known=require('./global-info-state').select(ctx)||{},missing=GLOBALS.filter(k=>!integer(known[k]));
 const entities=(list,quest=false)=>(list||[]).map(e=>({id:e.id??e.entityId,cardId:e.cardId,tags:e.tags??null,enchantments:e.enchantments??[],...thresholdState(e,ctx),
  ...(quest?{ProgressCurrent:e.ProgressCurrent,ProgressTotal:e.ProgressTotal,RewardDbfId:e.RewardDbfId}:{})})),
 inputs={context,gold:ctx.gold,sourceEntityId:e.id,learnedSpellDbfId:learned,
  ...(replayActor?{replayActor}:{}),
  roster:entities(rows),trinkets:entities(ctx.trinkets),heroPowers:entities(ctx.heroPowers),
  questEntities:entities(ctx.questEntities,true),questRewardEntities:entities(ctx.questRewardEntities),
  globals:known,typeModifiers:ctx.typeModifiers,handMax:ctx.handMax,boardMax:ctx.boardMax};
 return {context,source:{entityId:e.id,cardId:ID,learnedSpellDbfId:learned,spellCardId:spellId},
  ...(coinSpells.has(spellId)?{coinAmount:require('./hand-known-spells').SPECS[spellId].amount}:{}),
  ...(replayActor?{replayActor}:{}),inputHash:fingerprint(inputs),missing,known};
}
function runWorlds(ctx,entityId,cards,b,repeat,draft,originalGlobals,diagnose,forecastBudget){
 if(coinSpells.has(b.source.spellCardId))return coinWorld(ctx,b,repeat,draft);
 const fail=reason=>{diagnose(reason);return null;},cardFor=id=>cards.getCard(id,false);
 // Unknown nonnegative spell bonuses give a printed lower bound, never an
 // observed zero. Seed only the detached SDK frame and erase it afterwards.
 const base=makeSearchState(draft,{shareLiveObservations:true}),result=sdk.enumerate(draft,entityId,{cards:service(cards),projectedOrder:true,forecastBudget,
  primaryBattlecry:{count:repeat.count,taughtSpellCardId:b.source.spellCardId,
   spellBonusFloor:Object.fromEntries(GLOBALS.map(key=>[key,b.known[key]??0]))}},{maxWorlds:256,maxWork:2048});
 if(result.status!=='enumerated')return fail('TAUGHT_SPELL_REQUIRES_OBSERVATION:'+(result.reason||result.status));
 const outcomes=[];
 for(const world of result.worlds){
  const next=world.draft,thresholdIds=[];
  for(const key of ['board','hand','shop'])if(!equal(base[key].map(e=>[e.id,e.cardId]),next[key].map(e=>[e.id,e.cardId])))
   return fail('TAUGHT_SPELL_EXTRA_RESOURCE_ORDER_UNMODELED');
  for(const key of ['deity','trinkets'])if(!equal(base[key],next[key]))
   return fail('TAUGHT_SPELL_EXTRA_STATE_CHANGE_UNMODELED:'+key);
  if(!equal({...base.globalInfo,...Object.fromEntries(GLOBALS.map(key=>[key,b.known[key]??0]))},next.globalInfo))
   return fail('TAUGHT_SPELL_EXTRA_STATE_CHANGE_UNMODELED:globalInfo');
  for(const zone of ['board','hand','shop'])for(const old of base[zone]){
   const e=next[zone].find(e=>e.id===old.id);
   if(old.tags.CARDTYPE!=='MINION')continue;
   const before=threshold.knownState(threshold.inspect(old,base)),after=threshold.knownState(threshold.inspect(e,next)),
    completion=threshold.completionMarker(e,next),completed=before?.remaining===1&&after?.remaining===0
     &&before.threshold===after.threshold&&completion&&!!e.tags.DIVINE_SHIELD,
    rest=x=>({...x.tags,ATK:null,HEALTH:null,...(completed?{DIVINE_SHIELD:null}:{})});
   if(!equal(rest(old),rest(e))||!equal(old.enchantments,completed?e.enchantments.filter(m=>m!==completion):e.enchantments)
    ||![e.tags.ATK-old.tags.ATK,e.tags.HEALTH-old.tags.HEALTH].every(integer))
    return fail('TAUGHT_SPELL_NONSTAT_SUFFIX_UNMODELED');
   if(completed)thresholdIds.push(old.id);
   if(b.missing.length)for(const [axis,tag,key]of [['attack','ATK',GLOBALS[0]],['health','HEALTH',GLOBALS[1]]])
    if(b.missing.includes(key)&&e.tags[tag]>old.tags[tag])e.statBounds={...e.statBounds,
     [axis]:{min:e.tags[tag],max:null,basis:'taught-spell-current-bonus-unobserved'}};
  }
  next.globalInfo=structuredClone(originalGlobals);
  next.transitionEvents=[...structuredClone(draft.transitionEvents||[]),...(next.transitionEvents||[])];
  if(repeat.consumed.length)next.trinkets=next.trinkets.map(e=>repeat.consumed.some(s=>s.entityId===e.id)
   ?{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:e);
  outcomes.push({state:next,events:world.events,thresholdIds,...(world.result?.unpriced?.length?{unpriced:world.result.unpriced}:{})});
 }
 if(!outcomes.length)return null;
 const thresholdIds=[...new Set(outcomes.flatMap(o=>o.thresholdIds))],
  questOutcomes=outcomes.map(o=>require('./quest-growth-models').statQuestReceipt.describe(ctx,o.state,cardFor)),shared=questOutcomes[0],
  questChanges=shared?.changes?.length&&questOutcomes.every(change=>equal(change,shared))?shared:null,
  staff=b.source.spellCardId==='BG28_886'?{
  schema:'staff-of-enrichment/v1',context:b.context,sourceEntityId:entityId,sourceCardId:b.source.spellCardId,casterCardId:ID,
  dbfId:b.source.learnedSpellDbfId,owner:ctx.playerId,castCount:repeat.count,
  attack:catalog.BG28_886.printed.scriptSlots[0]+(b.known.TavernSpellAttackBuff??0),
  health:catalog.BG28_886.printed.scriptSlots[1]+(b.known.TavernSpellHealthBuff??0),
  rows:ctx.shop.filter(e=>e.tags.CARDTYPE==='MINION').map(e=>{const after=outcomes[0].state.shop.find(n=>n.id===e.id);return {
   entityId:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,before:{attack:e.tags.ATK,health:e.tags.HEALTH},
   attack:after.tags.ATK-e.tags.ATK,health:after.tags.HEALTH-e.tags.HEALTH};}),
  scope:'native learned primary; current shop floor and observed match installation are separate'}:null;
 return {expected:{schema:'taught-spell-battlecry/v1',...b,known:undefined,...(!b.replayActor?{position:ctx.board.length}:{}),
  ...(staff?{staff}:{}),
  ...(questChanges?{questChanges}:{}),
  count:repeat.count,consumed:repeat.consumed,repeatSources:repeat.sources,
  thresholdIds,before:frame(ctx,thresholdIds),outcomes:outcomes.map(o=>frame(o.state,o.thresholdIds)),
  ...(outcomes.some(o=>o.unpriced?.length)?{unpriced:[...new Set(outcomes.flatMap(o=>o.unpriced||[]))]}:{}),
  selection:'admissible-not-probabilistic',scope:b.missing.length?'known-primary-stat-floor':'known-primary-stat-worlds'},outcomes};
}
function inspect(ctx,entityId,cards,diagnose=()=>{},{forecastBudget=null}={}){
 const fail=reason=>{diagnose(reason);return null;},cardFor=id=>cards.getCard(id,false),b=binding(ctx,entityId,cardFor);
 if(!b)return fail('TAUGHT_SPELL_CURRENT_SOURCE_OR_LEARNED_ID_UNOBSERVED');
 if(ctx.board.length>=(ctx.boardMax??7))return fail('CAPACITY_PREFIX_TAUGHT_SPELL_NEEDS_BOARD_SPACE');
 const repeat=_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{source:ctx.hand.find(e=>e.id===entityId)});
 if(repeat.status!=='known')return fail('TAUGHT_SPELL_REPEAT_UNOBSERVED:'+repeat.reason);
 const draft=makeSearchState(ctx,{shareLiveObservations:true}),source=draft.hand.find(e=>e.id===entityId);
 draft.hand=draft.hand.filter(e=>e.id!==entityId);
 draft.board.push({...source,tags:{...source.tags,ZONE:'PLAY',ZONE_POSITION:draft.board.length+1}});
 const entry=require('./board-entry').apply(ctx,draft,{action:{kind:'play',entityId:source.id,cardId:source.cardId},
  handEntity:source.id,addBoard:source},cards);
 if(entry!==true)return fail('TAUGHT_SPELL_ENTRY_REQUIRES_OBSERVATION:'+(entry.reason||entry.status));
 return runWorlds(ctx,entityId,cards,b,repeat,draft,structuredClone(draft.globalInfo),diagnose,forecastBudget);
}
function coinWorld(ctx,b,repeat,draft){
  const goldGain=b.coinAmount*repeat.count;
  draft.gold+=goldGain;
  if(repeat.consumed.length)draft.trinkets=draft.trinkets.map(t=>repeat.consumed.some(s=>s.entityId===t.id)
   ?{...t,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:t);
  return {expected:{schema:'taught-spell-battlecry/v1',...b,known:undefined,...(!b.replayActor?{position:ctx.board.length}:{}),
   count:repeat.count,consumed:repeat.consumed,repeatSources:repeat.sources,goldGain,
   thresholdIds:[],before:frame(ctx,[]),outcomes:[frame(draft,[])],scope:'learned-coin-primary'},
   outcomes:[{state:draft,events:[],goldGain}]};
}
function inspectReplay(ctx,sourceId,targetId,cards,diagnose=()=>{},{forecastBudget=null}={}){
 const fail=reason=>{diagnose(reason);return null;},cardFor=id=>cards.getCard(id,false),
  rawActor=actors.findSource(ctx,sourceId),actor=actors.sourceBinding(ctx,rawActor,cardFor);
 if(!actor||sourceId===targetId||!integer(ctx.gold)||ctx.gold<actor.cost
  ||ctx.flags?.activated?.[sourceId]||ctx.flags?.heroReplayOptionUsed?.[sourceId]!=null)
  return fail('TAUGHT_SPELL_REPLAY_ACTOR_UNBOUND');
 const b=binding(ctx,targetId,cardFor,{zone:'PLAY',actor});
 if(!b)return fail('TAUGHT_SPELL_CURRENT_SOURCE_OR_LEARNED_ID_UNOBSERVED');
 const repeat=_reqBattlecryRepeat().battlecryRepeats(ctx,cardFor,{replays:actor.replays,source:ctx.board.find(e=>e.id===targetId)});
 if(repeat.status!=='known')return fail('TAUGHT_SPELL_REPEAT_UNOBSERVED:'+repeat.reason);
 const draft=makeSearchState(ctx,{shareLiveObservations:true}),originalGlobals=structuredClone(draft.globalInfo);
 return runWorlds(ctx,targetId,cards,b,repeat,draft,originalGlobals,diagnose,forecastBudget);
}
function wrapBoundCandidate(candidate,at,bind,{initialAction=candidate.action,markActivated=null}={}){
 const applyWorld=(draft,node,world)=>{
  if(candidate.apply?.(draft,node)===false)return false;
  if(world.goldGain)draft.gold+=world.goldGain;
  for(const key of ['board','hand','shop','globalInfo','globalInfoKnown','globalInfoKnownFields','trinkets','shopRaceBuffs',
   'questEntities','questRewardEntities','flags','deity','undeadPlayerBonus','transitionEvents'])draft[key]=cloneSharingLive(world.state[key]);
  markActivated?.(draft,at(node)?.expected);
  return true;
 };
 const result={...candidate,action:initialAction,actionForState:bind,terminal:true,terminalForState:()=>true,utility:0,
  modelBoundary:'taught-spell-actual-cast-requires-observation',
  validate:(node,options)=>(!candidate.validate||candidate.validate(node,options))&&!!bind(node,options),
  apply:(draft,node)=>{
   const e=at(node);if(!e)return false;
   if(e.outcomes.length===1)return applyWorld(draft,node,e.outcomes[0]);
   // Before complete bound evaluation, credit only the actual deployment.
   // An interrupted comparison must not retain one favorable random board.
   if(candidate.apply?.(draft,node)===false)return false;
   if(e.expected.consumed.length)draft.trinkets=draft.trinkets.map(t=>e.expected.consumed.some(s=>s.entityId===t.id)
    ?{...t,tags:{...t.tags,TAG_SCRIPT_DATA_NUM_1:0},scriptDataNum1:0}:t);
   markActivated?.(draft,e.expected);
   return true;
  },
  boundedOutcomesFor:(node,{transition,...options}={})=>{const e=at(node,options);if(!e||typeof transition!=='function')return null;
   return {scope:'admissible-not-probabilistic',expectedCount:e.outcomes.length,outcomeAt:i=>{
    const world=e.outcomes[i];if(!world)return null;
    const r=transition({...result,action:bind(node,options),apply:(draft,parent)=>applyWorld(draft,parent,world)});
    return ['known','observation_boundary'].includes(r.status)?r.nextState:null;
   }};
  }};
 return result;
}
function bindCandidate(candidate,ctx,brain,{diagnostics=[],forecastBudget=null}={}){
 if(candidate.action.kind!=='play'||candidate.addBoard?.cardId!==ID)return candidate;
 const entityId=candidate.action.entityId,cardFor=id=>brain.card(id);
 if(!binding(ctx,entityId,cardFor)){
  const source=ctx.hand.find(e=>e.id===entityId),slot=source&&learnedObservation(ctx,source),
   reason=slot==null?'TAUGHT_SPELL_LEARNED_ID_UNOBSERVED':!supportsDeployment(ctx,dbfIds.get(slot))
    ?'TAUGHT_SPELL_LEARNED_RULE_UNMODELED:'+slot:'TAUGHT_SPELL_CURRENT_INPUTS_UNOBSERVED';
  diagnostics.push({action:candidate.action,reason});return candidate;
 }
 const cache=new WeakMap(),at=(node,options={})=>{
  if(!cache.has(node)){
   const budget=options.forecastBudget??forecastBudget,
    result=inspect(node,entityId,brain.cards,reason=>{if(node===ctx)diagnostics.push({action:candidate.action,reason});},{...options,forecastBudget:budget});
   if(!result&&budget&&budget.now('taught.expected-budget')>=budget.deadline)return null;
   cache.set(node,result);
  }return cache.get(node);
 };
 const bind=(node,options)=>{const e=at(node,options)?.expected,base=candidate.actionForState?candidate.actionForState(node,options):candidate.action;return e&&base?{...base,position:e.position,
  taughtSpellExpected:e,reason:'打出已学法术的魔鳍学徒：按当前战吼次数比较所有原生施法结果，到账后重算'}:null;};
 return wrapBoundCandidate(candidate,at,bind,{initialAction:bind(ctx)??candidate.action});
}
function bindReplayCandidate(candidate,ctx,brain,{forecastBudget=null}={}){
 if(!actors.matchesAction(candidate.action))return null;
 const target=ctx.board?.find(e=>e.id===candidate.action.target);
 if(!target||target.cardId!==ID)return null;
 const cache=new WeakMap(),at=(node,options={})=>{
  if(!cache.has(node)){
   const budget=options.forecastBudget??forecastBudget,
    result=inspectReplay(node,candidate.action.entityId,candidate.action.target,brain.cards,()=>{},{...options,forecastBudget:budget});
   if(!result&&budget&&budget.now('taught-replay.expected-budget')>=budget.deadline)return null;
   cache.set(node,result);
  }return cache.get(node);
 };
 const initial=at(ctx);
 if(!initial||initial.expected.replayActor.cost!==candidate.cost)return null;
 const bind=(node,options)=>{const e=at(node,options)?.expected,base=candidate.actionForState?candidate.actionForState(node,options):candidate.action;
  return base&&e&&e.replayActor.cost===candidate.cost?{...base,...actors.actionFields(e.replayActor,base),
   taughtSpellExpected:e,reason:'重触发魔鳍学徒已学法术战吼：按当前战吼次数比较所有原生施法结果，到账后重算'}:null;};
 return wrapBoundCandidate(candidate,at,bind,{initialAction:bind(ctx),
  markActivated:(draft,e)=>{if(e?.replayActor?.kind==='activate')draft.flags={...draft.flags,activated:{...draft.flags?.activated,[candidate.action.entityId]:true}};}});
}
function buildReplayCandidates({action,entity,ctx,brain,durationMs=1200,forecastBudget=null}){
 const actor=actors.sourceBinding(ctx,entity,id=>brain.card(id));
 if(!actor||!actors.matchesAction({...action,cardId:actor.cardId}))return [];
 return [...new Set(action.targets||[])].flatMap(target=>{
  const candidate=bindReplayCandidate({action:{...action,cardId:actor.cardId,target,targetZone:'PLAY',
   ...actors.actionFields(actor,action)},cost:actor.cost,durationMs,utility:0},ctx,brain,{forecastBudget});
  return candidate?[candidate]:[];
 });
}
function validateAction(state,action,cardFor){
 const e=action.taughtSpellExpected,ctx=runtime.fromState(state,cardFor);
 if(!ctx||e?.schema!=='taught-spell-battlecry/v1')return false;
 if(e.replayActor){
  if(!actors.matchesAction(action)||!actors.parametersMatch(action,e.replayActor))return false;
  const actor=actors.sourceBinding(ctx,actors.findSource(ctx,action.entityId),cardFor),
   b=actor&&binding(ctx,action.target,cardFor,{zone:'PLAY',actor});
  return !!b&&e.inputHash===b.inputHash&&equal(e.source,b.source)&&equal(e.context,b.context)&&equal(e.replayActor,b.replayActor);
 }
 const b=binding(ctx,action.entityId,cardFor);
 return !!b&&action.kind==='play'&&action.cardId===ID&&e.inputHash===b.inputHash&&equal(e.source,b.source)
  &&equal(e.context,b.context)&&action.position===ctx.board.length&&action.position===e.position;
}
function capture(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=action.taughtSpellExpected,replay=!!e?.replayActor,
  targetId=replay?action.target:action.entityId,
  actor=replay&&ctx?actors.sourceBinding(ctx,actors.findSource(ctx,action.entityId),cardFor,{allowSpent:true}):null;
 const ids=[...(e?.repeatSources||[]),...(e?.consumed||[])].map(s=>s.entityId);
 return {context:ctx&&runtime.stamp(ctx),binding:ctx&&binding(ctx,targetId,cardFor,replay?{zone:'PLAY',actor}:{zone:'HAND'}),frame:ctx&&frame(ctx,e?.thresholdIds),
  ...(replay?{sourceUse:actors.captureUse(state,action),actor}:{}),
  source:ctx&&[...ctx.board,...ctx.hand].filter(e=>e.id===targetId).map(e=>({id:e.id,cardId:e.cardId,
   owner:e.tags.CONTROLLER,zone:e.tags.ZONE,learnedSpellDbfId:learnedObservation(ctx,e)}))[0],
  ...(e?.staff?{staff:require('./staff-of-enrichment-receipt').captureCurrentEffect(state,e.staff,cardFor,ctx)}:{}),
  modifiers:ctx?[...ctx.board,...ctx.trinkets].filter(e=>ids.includes(e.id)).map(e=>({id:e.id,cardId:e.cardId,
   controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,silenced:!!e.tags.SILENCED,dormant:!!e.tags.DORMANT,
   cardText:e.tags.CARDTEXT,scriptData:Object.fromEntries([1,2].map(n=>['TAG_SCRIPT_DATA_NUM_'+n,e.tags['TAG_SCRIPT_DATA_NUM_'+n]]))})):[],
  watermark:state.parser?.lineNumber};
}
function verify(action,before,after){
 const e=action.taughtSpellExpected,p=before?.taughtSpellProof,q=after?.taughtSpellProof,replay=!!e?.replayActor;
 if(e?.schema!=='taught-spell-battlecry/v1'
  ||(replay?!actors.matchesAction(action)||!actors.parametersMatch(action,e.replayActor)||action.target!==e.source?.entityId
    ||!equal({kind:action.kind,...p?.actor},e.replayActor)||!equal(p.actor,q?.actor)
    ||!Number.isFinite(before.gold)||after.gold!==before.gold-e.replayActor.cost+(e.goldGain??0)
    ||(e.replayActor.cost===0||e.goldGain)&&!actors.verifyUse({sourceEntityId:action.entityId,sourceCardId:action.cardId,owner:e.context?.playerId,targetEntityId:action.target},p,q)
   :action.kind!=='play'||action.cardId!==ID||before.gold+(e.goldGain??0)!==after.gold)
  ||!equal(p?.context,e.context)||!equal(q?.context,e.context)||p.binding?.inputHash!==e.inputHash||!equal(e.before,p.frame)
  ||p.source?.zone!==(replay?'PLAY':'HAND')||q.source?.zone!=='PLAY'||[p.source,q.source].some(s=>s.id!==e.source.entityId||s.cardId!==ID
   ||s.owner!==e.context.playerId||s.learnedSpellDbfId!==e.source.learnedSpellDbfId)
  ||!Number.isSafeInteger(p.watermark)||q.watermark<=p.watermark
  ||!_reqBattlecryRepeat().verifyRepeatSources(e,p.modifiers,q.modifiers,e.context.playerId,replay?{replays:e.replayActor.replays}:undefined))return false;
 const complete=e.outcomes.some(world=>['board','hand','shop'].every(zone=>world[zone].length===q.frame?.[zone]?.length&&world[zone].every((r,i)=>{
  const a=q.frame[zone][i];return ['entityId','cardId','owner','zone','position'].every(k=>r[k]===a[k])
   &&['attack','health'].every(k=>r[k]===null?a[k]===null:integer(a[k])&&a[k]>=r[k])
   &&(!r.threshold||['threshold','thresholdCompleted','divineShield'].every(k=>equal(r[k],a[k]))
    &&(r.damage===null||r.damage===a.damage));
 })));
 if(e.staff)action.staffOfEnrichmentReceipt={...require('./staff-of-enrichment-receipt').currentEffectReceipt(e.staff,p.staff,q.staff),
  currentUseConfirmed:complete,useKind:replay?'replayed-learned-minion-battlecry':'learned-minion-battlecry',sourceConsumed:false};
 return complete;
}
module.exports={ID,SPELLS,supportsSpell,service,binding,inspect,inspectReplay,bindCandidate,bindReplayCandidate,buildReplayCandidates,validateAction,capture,verify};
