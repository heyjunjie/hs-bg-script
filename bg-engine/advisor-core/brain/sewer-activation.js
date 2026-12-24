'use strict';
// Keep the existing known stat projection and stop at the random result.
// A fresh actual keyword, payment and paired growth permit the next decision.
// The Tavern family reuses these observation/receipt primitives. Its stats
// are guaranteed; the random keyword is never selected in the forecast.
const {isDeepStrictEqual:equal}=require('node:util'),current=require('../data/current-visible-state'),
 activity=require('../data/current-activity'),slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),present=require('../data/observed-values').present,
 {activationRuntime,sewerActivationCardMatches,tavernActivationCardMatches}=require('../data/activated-effects'),{KEYS}=require('./keyword-stew');
const IDS=new Set(['BG36_700','BG36_700_G']),integer=n=>Number.isSafeInteger(n)&&n>=0;
const TAVERN_IDS=new Set(['BG36_621','BG36_621_G']),TAVERN_KEYS=['TAUNT','DIVINE_SHIELD','WINDFURY'];
function keywords(e){
 if(!current.visible(e,{zones:['PLAY']}))return null;
 const result={};for(const key of KEYS){
  const value=e.tags[key];
  if(value!=null&&(![0,1].includes(value)||!current.currentTag(e,key)))return null;
  result[key]={value:value===1,line:e.tagSources?.[key]?.line??null};
 }return result;
}
function inspect(ctx,action,cardFor,{allowSpent=false,forecastDeployment=false}={}){
 const context=runtime.stamp(ctx),sources=ctx.board.filter(e=>e.id===action.entityId),targets=ctx.board.filter(e=>e.id===action.target);
 if(!context||action.kind!=='activate'||sources.length!==1||targets.length!==1)return null;
 const s=sources[0],t=targets[0],c=cardFor(s.cardId),r=activationRuntime(s),tag=s.tags,
  exhausted=Object.hasOwn(tag,'EXHAUSTED')?current.currentTag(s,'EXHAUSTED')?tag.EXHAUSTED:null:current.visible(s)?0:null;
 if(!IDS.has(s.cardId)||action.cardId!==s.cardId||s.id===t.id||!sewerActivationCardMatches(c,s.cardId)
  ||c.dbfId!==(s.cardId==='BG36_700'?132881:132882)||!r||!current.visible(s,{zones:forecastDeployment?['PLAY','HAND']:['PLAY']})
  ||tag.CONTROLLER!==ctx.playerId||activity.read(s,'SILENCED').value!==false||activity.read(s,'DORMANT').value!==false
  ||!(allowSpent?[0,1]:[0]).includes(exhausted)
  ||!current.currentTag(s,'INTERACTABLE_OBJECT')||!(allowSpent?[0,1]:[1]).includes(tag.INTERACTABLE_OBJECT)
  ||[1,2,3].some(n=>!integer(slots.read(s,n).value))||[4,5,6].some(n=>tag['TAG_SCRIPT_DATA_NUM_'+n]!=null)
  ||tag.INTERACTABLE_OBJECT_COST!=null&&(!current.currentTag(s,'INTERACTABLE_OBJECT_COST')||tag.INTERACTABLE_OBJECT_COST!==r.cost))return null;
 const text=c.text.replace('{0}',r.attack).replace('{1}',r.health).replace('{2}',r.cost);
 if(tag.CARDTEXT!=null&&(!current.currentTag(s,'CARDTEXT')||![c.text,text].includes(tag.CARDTEXT)))return null;
 const races=require('../data/current-static-races').read(t,ctx.playerId,ctx),observed=keywords(t),subset=t.tags.BACON_SUBSET_MURLOC;
 if(!races?.some(r=>r==='MURLOC'||r==='ALL')||!observed||t.tags.CONTROLLER!==ctx.playerId
  ||subset!=null&&(subset!==1||!current.currentTag(t,'BACON_SUBSET_MURLOC'))
  ||activity.read(t,'DORMANT').value!==false||!['ATK','HEALTH'].every(k=>integer(t.tags[k])&&current.currentTag(t,k))||!t.tags.HEALTH)return null;
 return {schemaVersion:1,context,source:{entityId:s.id,cardId:s.cardId,...r},target:{entityId:t.id,cardId:t.cardId,
  attack:t.tags.ATK,health:t.tags.HEALTH,keywords:Object.fromEntries(KEYS.map(k=>[k,observed[k].value]))}};
}
function bindCandidate(candidate,ctx,brain,{forecastDeployment=false}={}){
 const cardFor=id=>brain.card(id),bind=node=>{
  const e=inspect(node,candidate.action,cardFor,{forecastDeployment});return e&&e.source.cost===candidate.cost&&node.gold>=e.source.cost
   ?{...candidate.action,sewerActivationExpected:e}:null;
 },action=bind(ctx);if(!action)return null;
 return {...candidate,action,actionForState:bind,terminal:true,modelBoundary:'sewer-extra-keyword-requires-fresh-state',
  validate:node=>!!bind(node)&&(!candidate.validate||candidate.validate(node)),
  apply:(draft,node)=>!!bind(node)&&candidate.apply(draft,node)};
}
// Deployment forecasts reuse the same current primary and target model. The
// future action remains forecast-only until fresh server options are rebound.
function buildCandidates({action,entity,ctx,brain,durationMs,forecastDeployment=false}){
 const runtime=activationRuntime(entity);if(!runtime)return [];
 return require('./activation-model').stepsFor({action,entity,ctx,brain}).flatMap(step=>{
  const candidate=bindCandidate({action:{...action,target:step.target,activation:{kind:'buff-friendly-minion',...runtime},
   reason:step.reason},cost:step.cost,utility:0,apply:step.apply,durationMs},ctx,brain,{forecastDeployment});
  return candidate?[candidate]:[];
 });
}
function validateAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,action,cardFor);
 return !!e&&equal(e,action.sewerActivationExpected)&&ctx.gold>=e.source.cost
  &&equal(action.activation,{kind:'buff-friendly-minion',cost:e.source.cost,attack:e.source.attack,health:e.source.health});
}
function capture(state,action,cardFor){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null,target=ctx?.board.find(e=>e.id===action.target);
 return {watermark:state.parser?.lineNumber??null,expected:ctx&&inspect(ctx,action,cardFor,{allowSpent:true}),
  keywords:target&&keywords(target)};
}
function verify(action,before,after){
 const e=action.sewerActivationExpected,p=before?.sewerActivationProof,q=after?.sewerActivationProof;
 if(e?.schemaVersion!==1||!IDS.has(action.cardId)||!equal(e,p?.expected)||!q?.expected
  ||e.source.entityId!==action.entityId||e.source.cardId!==action.cardId||e.target.entityId!==action.target
  ||!equal(e.context,q.expected.context)||!equal(e.source,q.expected.source)
  ||e.target.entityId!==q.expected.target.entityId||e.target.cardId!==q.expected.target.cardId
  ||!Number.isSafeInteger(p.watermark)||!Number.isSafeInteger(q.watermark)||q.watermark<=p.watermark
  ||!Number.isFinite(before.gold)||before.gold<e.source.cost||after.gold!==before.gold-e.source.cost
  ||q.expected.target.attack<e.target.attack+e.source.attack||q.expected.target.health<e.target.health+e.source.health)return false;
 return KEYS.some(k=>e.target.keywords[k]===false&&q.keywords?.[k]?.value===true
  &&Number.isSafeInteger(q.keywords[k].line)&&q.keywords[k].line>p.watermark&&q.keywords[k].line<=q.watermark);
}
function inspectTavern(ctx,action,cardFor,{allowSpent=false,diagnose=()=>{}}={}){
 const fail=reason=>{diagnose(reason);return null;};
 const context=runtime.stamp(ctx),sources=ctx.board.filter(e=>e.id===action.entityId);
 if(!context||action.kind!=='activate'||sources.length!==1||!integer(ctx.botPlayerId)
  ||!ctx.botPlayerId||ctx.botPlayerId===ctx.playerId)return fail('TAVERN_ACTIVATION_CONTEXT_UNOBSERVED');
 const s=sources[0],c=cardFor(s.cardId),r=activationRuntime(s),t=s.tags;
 const missingSlots=[1,2,3].filter(n=>!integer(slots.read(s,n).value));
 if(missingSlots.length)return fail('TAVERN_ACTIVATION_PARAMETERS_UNOBSERVED:'+missingSlots.join(','));
 if(!TAVERN_IDS.has(s.cardId)||action.cardId!==s.cardId||!tavernActivationCardMatches(c,s.cardId)
  ||c.dbfId!==(s.cardId==='BG36_621'?133705:133706)||!r||!current.visible(s,{zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||activity.read(s,'SILENCED').value!==false||activity.read(s,'DORMANT').value!==false
  ||!current.currentTag(s,'EXHAUSTED')||!(allowSpent?[0,1]:[0]).includes(t.EXHAUSTED??0)
  ||!current.currentTag(s,'INTERACTABLE_OBJECT')||!(allowSpent?[0,1]:[1]).includes(t.INTERACTABLE_OBJECT)
  ||[4,5,6].some(n=>t['TAG_SCRIPT_DATA_NUM_'+n]!=null)
  ||t.INTERACTABLE_OBJECT_COST!=null&&(!current.currentTag(s,'INTERACTABLE_OBJECT_COST')||!integer(t.INTERACTABLE_OBJECT_COST)))return fail('TAVERN_ACTIVATION_CURRENT_SOURCE_UNOBSERVED');
 const text=c.text.replace('{0}',r.cost).replace('{1}',r.attack).replace('{2}',r.health);
 if(t.CARDTEXT!=null&&(!current.currentTag(s,'CARDTEXT')||![c.text,text].includes(t.CARDTEXT)))return fail('TAVERN_ACTIVATION_CURRENT_TEXT_UNOBSERVED');
 const targets=ctx.shop.filter(e=>e.tags?.CARDTYPE==='MINION');
 if(!targets.length)return fail('TAVERN_ACTIVATION_EMPTY_RECIPIENTS');
 if(new Set(targets.map(e=>e.id)).size!==targets.length)return fail('TAVERN_ACTIVATION_RECIPIENT_IDENTITY_UNOBSERVED');
 const recipients=[];
 for(const e of targets){
  if(!current.visible(e,{zones:['PLAY']})||e.tags.CONTROLLER!==ctx.botPlayerId
   ||!['ATK','HEALTH'].every(k=>integer(e.tags[k])&&current.currentTag(e,k))||!e.tags.HEALTH
   ||!Number.isSafeInteger(e.tags.ATK+r.attack)||!Number.isSafeInteger(e.tags.HEALTH+r.health))return fail('TAVERN_ACTIVATION_RECIPIENT_STATS_UNOBSERVED:'+e.id);
  recipients.push({entityId:e.id,cardId:e.cardId,attack:e.tags.ATK,health:e.tags.HEALTH});
 }
 return {schemaVersion:1,scope:'guaranteed-tavern-stat-prefix',context,shopOwner:ctx.botPlayerId,
  source:{entityId:s.id,cardId:s.cardId,...r},recipients:recipients.sort((a,b)=>a.entityId-b.entityId)};
}
function bindTavernCandidate(candidate,ctx,brain,{diagnostics=[]}={}){
 const cardFor=id=>brain.card(id),bind=node=>{
  const e=inspectTavern(node,candidate.action,cardFor,{diagnose:reason=>{
   if(node===ctx)diagnostics.push({action:candidate.action,reason});
  }});
  return e&&e.source.cost===candidate.cost&&node.gold>=e.source.cost
   ?{...candidate.action,tavernActivationExpected:e}:null;
 },action=bind(ctx);if(!action)return null;
 return {...candidate,action,actionForState:bind,
  validate:node=>!!bind(node)&&(!candidate.validate||candidate.validate(node)),
  apply:(draft,node)=>!!bind(node)&&candidate.apply(draft,node)};
}
function validateTavernAction(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor),e=ctx&&inspectTavern(ctx,action,cardFor);
 return !!e&&equal(e,action.tavernActivationExpected)&&ctx.gold>=e.source.cost
  &&equal(action.activation,{kind:'buff-tavern-minions',cost:e.source.cost,attack:e.source.attack,health:e.source.health});
}
function captureTavern(state,action,cardFor){
 const ctx=typeof cardFor==='function'?runtime.fromState(state,cardFor):null,
  defs=require('../data/frozen-form-inventory').branchesOf(action.cardId)?.branches||[],branches=[],
  ledger=state.parser?.lifeResourceLedger?.(),frameMark=ledger?.watermark(),
  appliedFrames=ledger?.identityFrames.filter(frame=>frame.type==='POWER'&&frame.entityId===action.entityId
   &&frame.cardId===action.cardId&&frame.owner===ctx?.playerId&&!frame.targetId
   &&frame.channel==='PowerTaskList'&&frame.completed===true&&frame.completedAtSource?.channel==='PowerTaskList')
   .map(frame=>({id:frame.frameId,start:frame.line,end:frame.completedAtSource.line}));
 for(const target of ctx?.shop||[])for(const e of target.enchantments||[]){
  const def=defs.find(d=>d.cardId===e.cardId),c=def&&cardFor(e.cardId),
   raw={id:e.entityId,cardId:e.cardId,tags:e.sourceTags,tagSnapshot:e.tagSnapshot,tagSources:e.tagSources,memoryScriptSlots:e.memoryScriptSlots,live:e.live};
  if(!def||c?.dbfId!==def.dbfId||c.text!==def.text||!current.visible(raw,{types:['ENCHANTMENT'],zones:['PLAY']})
   ||!['CREATOR','ATTACHED'].every(k=>current.currentTag(raw,k))
   ||e.originEntityId!==action.entityId||e.attachedEntityId!==target.id)continue;
  branches.push({entityId:e.entityId,cardId:e.cardId,recipientEntityId:target.id,recipientCardId:target.cardId,
   sourceEntityId:e.originEntityId,keyword:def.keyword,observedLine:e.tagSnapshot.line,
   creatorDbfId:current.currentTag(raw,'CREATOR_DBID')?raw.tags.CREATOR_DBID:null,
   attack:slots.read(raw,1).value,health:slots.read(raw,2).value});
 }
 return {watermark:state.parser?.lineNumber??null,expected:ctx&&inspectTavern(ctx,action,cardFor,{allowSpent:true}),
  ...(frameMark?{frameMark:{streamId:frameMark.streamId,epoch:frameMark.epoch,frameSequence:ledger.frameSequence},appliedFrames}:{}),
  branches,statLines:(ctx?.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION').map(e=>({entityId:e.id,
   attack:e.tagSources?.ATK?.channel==='PowerTaskList'?e.tagSources.ATK.line:null,
   health:e.tagSources?.HEALTH?.channel==='PowerTaskList'?e.tagSources.HEALTH.line:null})),
  keywords:(ctx?.shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION').map(e=>({entityId:e.id,cardId:e.cardId,
   values:Object.fromEntries(TAVERN_KEYS.map(k=>[k,{value:present(e.tags[k]),
    current:current.currentTag(e,k),line:e.tagSources?.[k]?.line??null}]))}))};
}
function tavernReceipt(action,before,after){
 const e=action.tavernActivationExpected,p=before?.tavernActivationProof,q=after?.tavernActivationProof,
  fail={status:'unobserved',scope:'guaranteed-tavern-stat-prefix',keywordStatus:'unobserved'};
 if(e?.schemaVersion!==1||e.scope!==fail.scope||!TAVERN_IDS.has(action.cardId)||!equal(e,p?.expected)
  ||!q?.expected||action.kind!=='activate'||e.source.entityId!==action.entityId||e.source.cardId!==action.cardId
  ||!equal(e.context,q.expected.context)||e.shopOwner!==q.expected.shopOwner||!equal(e.source,q.expected.source)
  ||!Number.isSafeInteger(p.watermark)||!Number.isSafeInteger(q.watermark)||q.watermark<=p.watermark
  ||!p.frameMark||!q.frameMark||p.frameMark.streamId!==q.frameMark.streamId||p.frameMark.epoch!==q.frameMark.epoch
  ||!Number.isFinite(before.gold)||before.gold<e.source.cost||after.gold!==before.gold-e.source.cost
  ||e.recipients.length!==q.expected.recipients.length||!e.recipients.every((r,i)=>{
   const n=q.expected.recipients[i];return n.entityId===r.entityId&&n.cardId===r.cardId
    &&n.attack>=r.attack+e.source.attack&&n.health>=r.health+e.source.health;
  }))return fail;
 const applied=q.appliedFrames.filter(frame=>frame.id>p.frameMark.frameSequence&&frame.start>p.watermark&&frame.end<=q.watermark);
 if(applied.length!==1)return fail;
 const [frame]=applied;
 const within=line=>Number.isSafeInteger(line)&&line>frame.start&&line<=frame.end;
 if(e.recipients.some(r=>{
  const observation=q.statLines.find(row=>row.entityId===r.entityId);
  return e.source.attack>0&&!within(observation?.attack)||e.source.health>0&&!within(observation?.health);
 }))return fail;
 const keywords=e.recipients.map(r=>{
  const old=p.keywords?.find(k=>k.entityId===r.entityId&&k.cardId===r.cardId),
   now=q.keywords?.find(k=>k.entityId===r.entityId&&k.cardId===r.cardId);
  return {entityId:r.entityId,cardId:r.cardId,
   present:TAVERN_KEYS.filter(k=>now?.values[k]?.current&&now.values[k].value),
   newlyObserved:TAVERN_KEYS.filter(k=>old?.values[k]?.current&&!old.values[k].value&&now?.values[k]?.current
    &&now.values[k].value&&Number.isSafeInteger(now.values[k].line)&&now.values[k].line>p.watermark&&now.values[k].line<=q.watermark)};
 });
 const branches=(q.branches||[]).filter(b=>!(p.branches||[]).some(a=>a.entityId===b.entityId)
  &&b.sourceEntityId===e.source.entityId&&b.observedLine>p.watermark&&b.observedLine<=q.watermark
  &&e.recipients.some(r=>r.entityId===b.recipientEntityId&&r.cardId===b.recipientCardId));
 const sourceDbfId=action.cardId==='BG36_621'?133705:133706;
 const branchResults=keywords.flatMap(recipient=>{
  const matches=branches.filter(b=>b.recipientEntityId===recipient.entityId);
  if(matches.length!==1)return [];
  const [branch]=matches;
  return branch.creatorDbfId===sourceDbfId&&branch.attack===e.source.attack&&branch.health===e.source.health
   &&(branch.keyword===null||recipient.present.includes(branch.keyword))?[branch]:[];
 });
 const keywordStatus=branchResults.length===e.recipients.length?'source-linked-branches'
  :keywords.every(k=>k.present.length)?'observed-post-action-presence':'unobserved';
 return {status:'confirmed',scope:e.scope,sourceFrame:frame,keywordStatus,keywords,branches,branchResults,
  branchSelectionRuleKnown:false,probabilitiesKnown:false};
}
module.exports={IDS,inspect,bindCandidate,buildCandidates,validateAction,capture,verify,TAVERN_IDS,
 inspectTavern,bindTavernCandidate,validateTavernAction,captureTavern,tavernReceipt};
