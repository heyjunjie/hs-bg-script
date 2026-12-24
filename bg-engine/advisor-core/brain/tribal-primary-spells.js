'use strict';
const _reqEffectTransition = () => require('./effect-transition');
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const rules=require('../data/tavern-spell-mechanisms.json').rules,catalog=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),activity=require('../data/current-activity'),runtime=require('./spell-runtime-context'),
 configs={BG28_888:{mark:'BG28_888e',markDbf:105272,mode:'unique-per-type'},BG34_272:{mark:'BG34_272e',markDbf:130528,mode:'repeat-per-distinct-type'}},
 integer=n=>Number.isSafeInteger(n)&&n>=0,id=e=>e.id??e.entityId,plain=s=>String(s??'').replace(/<[^>]*>|\s/g,''),
 normalize=r=>r==='MECHANICAL'?'MECH':r==='QUILLBOAR'?'QUILBOAR':r,reject=reason=>({status:'observation-boundary',reasons:[reason]});
function definitionMatches(cardId,c){const rule=rules[cardId];return !!configs[cardId]&&c?.id===cardId&&c.dbfId===rule.dbfId&&c.type==='Battleground_spell'&&c.set==='Battlegrounds'
 &&c.cost===catalog[cardId].printed.cost&&plain(c.text)===plain(rule.sourceText)&&rule.printedSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n
  &&(c.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||c.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===n));}
function definitionsBound(cardId,cardFor){if(typeof cardFor!=='function')return false;const cfg=configs[cardId],mark=cfg&&cardFor(cfg.mark);return definitionMatches(cardId,cardFor(cardId))&&mark?.id===cfg.mark&&mark.dbfId===cfg.markDbf
 &&mark.type==='Enchantment'&&mark.set==='Battlegrounds'&&plain(mark.text)==='+{0}/+{1}。'&&[0,0,null,null,null,null].every((n,i)=>(mark.scriptNums?.[i]??null)===n
 &&(mark.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||mark.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===n));}
function currentMark(mark,row,cardId,owner){if(!mark?.tags)return false;const t=mark.tags,keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
 return t?.ENTITY_ID===mark.id&&t.CARDTYPE==='ENCHANTMENT'&&t.ZONE==='PLAY'&&t.CONTROLLER===owner&&t.ATTACHED===row.entityId
  &&integer(t.CREATOR)&&t.CREATOR>0&&t.CREATOR_DBID===rules[cardId].dbfId&&[t.TAG_SCRIPT_DATA_NUM_1,t.TAG_SCRIPT_DATA_NUM_2].every(integer)
  &&_reqDataCurrentScriptSlots().unused(mark,3)&&keys.every(k=>current.currentTag(mark,k))
  &&(t.CARDTEXT==null||current.currentTag(mark,'CARDTEXT'))
  &&[t.CARDTEXT,mark.cardText].every(text=>text==null||['+{0}/+{1}。',`+${t.TAG_SCRIPT_DATA_NUM_1}/+${t.TAG_SCRIPT_DATA_NUM_2}。`].includes(plain(text)));
}
function recipients(ctx,cardFor){
 const board=ctx.board||[],rows=[];if(board.length>7||new Set(board.map(id)).size!==board.length)return null;
 const records=require('../data/season-card-data').seasonCardData(ctx.clientBuild??ctx.game?.clientBuild)?.catalog.records??catalog;
 for(const e of board){const c=cardFor(e.cardId),f=records[e.cardId],t=e.tags||{},races=c?.races?.map(normalize),
   // Existing native recruit births are fully modeled state, not client
   // observations. Their private IDs must survive later tribal operations.
   projected=require('./planning-state').isGeneratedProjection(e);
  const effective=require('../data/current-effective-races').read(e,ctx,cardFor),damage=require('./minion-copy').currentDamage(e);if(!effective)return null;
  const currentRaces=effective.races.map(normalize);
  if(!(integer(id(e))&&id(e)>0||projected)||c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||!require('./copy-eligibility').battlegroundMinionDefinition(c)
   ||!Array.isArray(races)||JSON.stringify(races)!==JSON.stringify(f?.printed.races?.map(normalize))||new Set(races).size!==races.length
   ||t.CONTROLLER!==ctx.playerId||t.ZONE!=='PLAY'||t.CARDTYPE!=='MINION'||![t.ATK,t.HEALTH].every(integer)||t.HEALTH<=0
   ||!integer(damage)||damage>=t.HEALTH||['CONTROLLER','ZONE','CARDTYPE','ATK','HEALTH'].some(k=>!current.currentTag(e,k))
   ||activity.read(e,'DORMANT').value!==false||activity.read(e,'SILENCED').value===null||!Array.isArray(e.enchantments)
   ||['CARDRACE','CARDRACE2'].some(k=>t[k]!=null&&(!current.currentTag(e,k)||t[k]!==c.tags?.[k]
    &&!races.includes(normalize(t[k]))&&!currentRaces.includes(normalize(t[k])))))return null;
  rows.push({entityId:id(e),cardId:e.cardId,controller:t.CONTROLLER,zone:'board',races:currentRaces,modifier:effective.modifier,before:{attack:t.ATK,health:t.HEALTH,damage},dormant:false,silenced:activity.read(e,'SILENCED').value});
 }return rows;
}
function inspect(ctx,effect,targetId,spell,cardFor){
 const cfg=configs[spell?.cardId],context=runtime.stamp(ctx),rows=recipients(ctx,cardFor);
 if(!cfg||!context||targetId!=null||ctx.flags?.tribalPrimaryReceiptRequired!=null||!definitionsBound(spell.cardId,cardFor)||!rows?.length
  ||(ctx.hand||[]).filter(e=>id(e)===id(spell)&&e.cardId===spell.cardId).length!==1||effect?.kind!=='tribal-current-stats'||effect.duration!=='permanent'
  ||![effect.attack,effect.health].every(integer)||!require('./nature-blessing-native').callbackInputsObserved(ctx))return reject('tribal-primary-current-context-unobserved');
 const representatives=require('../data/tribal-selection').representativeSets(rows);if(!representatives)return reject('tribal-primary-current-types-unmodeled');
 let selected=rows,multiplier=1,selectionMode='exact-visible-set';
 if(cfg.mode==='unique-per-type'){
  selectionMode=representatives.sets.length===1?'exact-visible-set':'unobserved-subset';
  selected=rows.filter(r=>representatives.sets.some(set=>set.includes(r.entityId)));
 }else multiplier=1+representatives.count;
 if(!selected.length)return reject('tribal-primary-no-current-recipient');
 for(const row of selected){const marks=ctx.board.find(e=>id(e)===row.entityId).enchantments.filter(m=>m.cardId===cfg.mark);
  if(marks.length){const observed=marks.map(m=>({id:m.entityId??m.id,cardId:m.cardId,tags:m.sourceTags,tagSnapshot:m.tagSnapshot,tagSources:m.tagSources,memoryScriptSlots:m.memoryScriptSlots,live:m.live,cardText:m.cardText}));
   if(observed.some(mark=>!currentMark(mark,row,spell.cardId,ctx.playerId)))return reject('tribal-primary-existing-mark-requires-merge-receipt');
   const previous=observed.map(mark=>({id:mark.id,creator:mark.tags.CREATOR,attack:mark.tags.TAG_SCRIPT_DATA_NUM_1,health:mark.tags.TAG_SCRIPT_DATA_NUM_2}));
   if(spell.cardId==='BG34_272'){
    if(previous.length!==1)return reject('tribal-primary-existing-mark-requires-merge-receipt');
    row.previousMark=previous[0];
   }else row.previousMarks=previous;
  }
  row.attack=effect.attack*multiplier;row.health=effect.health*multiplier;
  if(![row.attack,row.health,row.before.attack+row.attack,row.before.health+row.health].every(integer))return reject('tribal-primary-amount-unobserved');
 }
 return {status:'bound',cardId:spell.cardId,context,sourceEntityId:id(spell),attack:effect.attack,health:effect.health,multiplier,selectionMode,
  ...(cfg.mode==='unique-per-type'?{recipientSets:representatives.sets}:{}),
  roster:rows.map(r=>({entityId:r.entityId,cardId:r.cardId,controller:r.controller,races:r.races,modifier:r.modifier,dormant:r.dormant,silenced:r.silenced})),rows:selected,
  scope:cfg.mode+'; maximum distinct-type representatives with each ALL counted once; current-owned-board; shared bounded external casts; existing additive marks and new attachments prove complete current cast totals; ambiguous Tea identity requires observation without assumed probabilities'};
}
function apply(ctx,effect,{spell,cardFor,cards}={}){const initial=effect.tribalSelection;
 if(initial?.status!=='bound'||JSON.stringify(runtime.stamp(ctx))!==JSON.stringify(initial.context))return reject('tribal-primary-selection-unbound');
 const source=ctx.hand.find(e=>id(e)===initial.sourceEntityId&&e.cardId===initial.cardId),
  x=inspect(ctx,effect,null,source,cardFor),equal=require('node:util').isDeepStrictEqual;
 if(x.status!=='bound')return x;
 if(!equal(x.context,initial.context)||!equal(x.roster,initial.roster)||x.selectionMode!==initial.selectionMode
  ||!equal(x.recipientSets,initial.recipientSets)||!equal(x.rows.map(r=>[r.entityId,r.cardId,r.controller]),initial.rows.map(r=>[r.entityId,r.cardId,r.controller])))
  return reject('tribal-primary-repeat-recipient-footprint-changed');
 const random=ctx.tribalPrimaryRandom??effect.tribalPrimaryRandom;
 let selected=x.rows;
 if(x.selectionMode==='unobserved-subset'){
  if(!random)return {status:'deterministic',nextState:{...ctx},events:[]};
  const ids=require('./sdk-end-turn').pickProjected(x.recipientSets,random,{probabilityKnown:false});
  selected=x.rows.filter(row=>ids.includes(row.entityId));
 }
 const selectedIds=new Set(selected.map(row=>row.entityId)),ordered=ctx.board.filter(e=>selectedIds.has(id(e))),
  // Each external cast owns all of its distinct-type rounds and native
  // callbacks. Rebinding the current state never invents a primary mark.
  sequence=x.cardId==='BG34_272'?{statOperations:Array.from({length:x.multiplier},()=>ordered.map(e=>
   ({targetId:id(e),targetZone:'BOARD',attack:x.attack,health:x.health}))).flat()}
   :{recipientIds:ordered.map(id)},
  result=require('./hand-keyword-primary').projectNative(ctx,{kind:'stats',attack:x.attack,health:x.health,duration:'permanent'},null,source,cardFor,
   {cards,stats:true,applyKeyword:false,...sequence});
 return {...result,events:(result.events||[]).map(event=>{
  if(!event.primarySpellEffect)return event;
  const row=selected.find(row=>row.entityId===event.targetId);
  return {...event,targetCardId:row.cardId,trigger:'tribal-primary'};
 })};}
function decorate(result,selection){if(!result.nextState)return result;
 const castCount=result.castCount??1;
 if(!Number.isSafeInteger(castCount)||castCount<1||castCount>32)return reject('tribal-primary-repeat-count-unmodeled');
 const totals=new Map();
 for(const event of result.events||[]){
  if(!event.primarySpellEffect||event.trigger!=='tribal-primary'||event.sourceEntityId!==selection.sourceEntityId||event.sourceCardId!==selection.cardId)continue;
  const total=totals.get(event.targetId)??{attack:0,health:0};
  totals.set(event.targetId,{attack:total.attack+event.attack,health:total.health+event.health});
 }
 const projectedSubset=selection.selectionMode==='unobserved-subset'&&totals.size>0,
  ambiguous=selection.selectionMode==='unobserved-subset'&&!projectedSubset,
  tribalRecipients={...structuredClone(selection),castCount};
 if(projectedSubset){tribalRecipients.selectionMode='exact-visible-set';tribalRecipients.rows=tribalRecipients.rows.filter(row=>totals.has(row.entityId));}
 if(!ambiguous)tribalRecipients.rows=tribalRecipients.rows.map(row=>({...row,...(totals.get(row.entityId)??{attack:0,health:0})}));
 return {...result,...(ambiguous?{status:'observation-boundary',knownPrefix:true,reasons:[...(result.reasons||[]),
   castCount>1?'tea-repeated-recipient-subset-unobserved':'tea-recipient-subset-unobserved']}:{}),
  tribalRecipients,nextState:{...result.nextState,flags:{...result.nextState.flags,tribalPrimaryReceiptRequired:selection.sourceEntityId}}};}

function capture(state,action,cardFor){const ctx=runtime.fromState(state,cardFor),source=state.entities.get(action.entityId),cfg=configs[action.cardId],clone=raw=>{
 const e=state.currentEntity?.(raw)??raw,numbers=current.memoryNumberView(e);
 return {id:id(e),cardId:e.cardId,tags:structuredClone(e.tags),cardText:e.cardText??null,tagSnapshot:structuredClone(e.tagSnapshot??null),tagSources:structuredClone(e.tagSources??{}),
  ...(e.memoryScriptSlots?{memoryScriptSlots:structuredClone(e.memoryScriptSlots)}:{}),...(numbers?{live:numbers}:{})};};
 const ledger=action.cardId==='BG34_272'?state.parser?.lifeResourceLedger?.():null,
  appliedPowers=ledger?.hasTaskMetadata?ledger.identityFrames.filter(frame=>frame.type==='POWER'
   &&frame.entityId===action.entityId&&frame.cardId===action.cardId&&frame.owner===ctx?.playerId
   &&frame.completed===true&&frame.completedAtSource?.channel==='PowerTaskList'):null;
 return {context:ctx&&runtime.stamp(ctx),definitionsBound:!!cfg&&definitionsBound(action.cardId,cardFor),roster:ctx&&recipients(ctx,cardFor),watermark:state.parser?.lineNumber??null,
  callbackRoster:ctx?[...ctx.board,...ctx.hand].filter(e=>e.tags?.CARDTYPE==='MINION').map(e=>[id(e),e.cardId,e.tags.CONTROLLER,e.tags.ZONE,activity.read(e,'DORMANT').value,activity.read(e,'SILENCED').value]):null,
  ...(appliedPowers?{appliedPowers}:{}),
  source:source&&{...clone(source),zoneTransitions:structuredClone(source.zoneTransitions??[])},
  marks:cfg?[...state.entities.values()].filter(e=>e.cardId===cfg.mark).map(clone):null};}
function spellCastWindow(x,b,a){
 const transitions=a.source.zoneTransitions||[],belongs=f=>f.type==='PLAY'&&f.entityId===x.sourceEntityId
  &&f.cardId===x.cardId&&f.owner===x.context.playerId&&f.channel==='PowerTaskList';
 const start=transitions.find(row=>row.from==='HAND'&&row.to==='PLAY'&&row.line>b.watermark
  &&row.channel==='PowerTaskList'&&row.causes?.some(belongs));
 const root=start?.causes.find(belongs);
 const end=root&&transitions.find(row=>row.from==='PLAY'&&['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(row.to)
  &&row.channel==='PowerTaskList'&&row.line>start.line&&row.line<=a.watermark
  &&row.causes?.some(f=>f.frameId===root.frameId&&belongs(f)));
 return end?{start:start.line,end:end.line,frameId:root.frameId}:null;
}
function verify(x,b,a,source,{playedExpected,playedAfter,playedBefore}={}){const cfg=configs[x?.cardId],equal=require('node:util').isDeepStrictEqual;
 if(!cfg||x.status!=='bound'||source?.cardId!==x.cardId||source.entityId!==x.sourceEntityId||source.effectKind!=='tribal-current-stats'
  ||source.attack!==x.attack||source.health!==x.health||!x.rows?.length||!equal(b?.context,x.context)||!equal(a?.context,x.context)
  ||!b.definitionsBound||!a.definitionsBound||!b.roster||!a.roster||!equal(b.callbackRoster,a.callbackRoster)||!integer(b.watermark)||!integer(a.watermark)||a.watermark<b.watermark)return false;
 const shape=rows=>rows.map(r=>[r.entityId,r.cardId,r.controller,r.races,r.modifier,r.dormant,r.silenced]);
 if(!equal(shape(b.roster),shape(a.roster))||!equal(shape(b.roster),shape(x.roster))
  ||b.source?.id!==x.sourceEntityId||a.source?.id!==x.sourceEntityId||b.source.tags.ZONE!=='HAND'||!['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(a.source.tags.ZONE))return false;
 const sourceText=plain(rules[x.cardId].sourceText),allowed=[sourceText,sourceText.replaceAll('{0}',String(x.attack)).replaceAll('{1}',String(x.health))];
 for(const proof of [b,a]){const s=proof.source,t=s?.tags;
  if(s.cardId!==x.cardId||t.CONTROLLER!==x.context.playerId||!['SPELL','BATTLEGROUND_SPELL'].includes(t.CARDTYPE)
   ||t.TAG_SCRIPT_DATA_NUM_1!==x.attack||t.TAG_SCRIPT_DATA_NUM_2!==x.health
   ||['CONTROLLER','ZONE','CARDTYPE','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].some(k=>!current.currentTag(s,k))
   ||t.CARDTEXT!=null&&!current.currentTag(s,'CARDTEXT')||[t.CARDTEXT,s.cardText].some(text=>text!=null&&!allowed.includes(plain(text))))return false;
 }
 const ambiguous=x.selectionMode==='unobserved-subset',castCount=x.castCount??1;if(!Number.isSafeInteger(castCount)||castCount<1||castCount>32
  ||!['exact-visible-set','unobserved-subset'].includes(x.selectionMode)||ambiguous&&x.cardId!=='BG28_888')return false;
 if(ambiguous&&playedExpected?.tribalPrimaryOutcomes){
  const frames=require('./played-dragon-growth'),plans=playedExpected.tribalPrimaryOutcomes;
  if(playedExpected.scope!=='represented-full-transition'||!equal(playedExpected.context,x.context)
   ||!equal(playedBefore?.context,x.context)||!equal(playedAfter?.context,x.context)
   ||!frames.matches(playedExpected.before,playedBefore.frame)||plans.length!==playedExpected.outcomes.length)return false;
  return plans.some((plan,index)=>{
   if(!frames.matches(playedExpected.outcomes[index],playedAfter.frame))return false;
   const rows=plan.map(primary=>{const row=x.rows.find(row=>row.entityId===primary.entityId);
    return row&&{...row,attack:primary.attack,health:primary.health};});
   return rows.every(Boolean)&&verify({...x,selectionMode:'exact-visible-set',rows},b,a,source);
  });
 }
 if(ambiguous&&castCount!==1)return false;
 const oldMarks=new Map(b.marks.map(m=>[m.id,m])),marks=a.marks.filter(m=>!oldMarks.has(m.id)),zero=x.attack===0&&x.health===0,
  keys=['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'],merged=x.cardId==='BG28_888'?a.marks.filter(m=>{
   const old=oldMarks.get(m.id);return old&&keys.some(key=>old.tags[key]!==m.tags[key]);
  }):[],changedMarks=[...marks,...merged],applied=!!(b.appliedPowers||a.appliedPowers),
  window=merged.length||applied?spellCastWindow(x,b,a):null,
  powers=applied?(a.appliedPowers??[]).filter(power=>power.line>=window?.start&&power.completedAtSource.line<=a.watermark
   &&power.parents?.some(frame=>frame.frameId===window.frameId)):[],
  fromCast=tag=>tag?.channel==='PowerTaskList'&&powers.some(power=>tag.causes?.at(-1)?.frameId===power.frameId
   &&tag.line>power.line&&tag.line<=power.completedAtSource.line),
  selected=ambiguous?zero?x.recipientSets?.[0]:[...new Set(changedMarks.map(m=>m.tags.ATTACHED))]:x.rows.map(r=>r.entityId);
 if(!Array.isArray(selected)||ambiguous&&(!equal(require('../data/tribal-selection').representativeSets(x.roster)?.sets,x.recipientSets)
  ||!x.recipientSets.some(set=>equal(set,[...selected].sort((a,b)=>a-b)))))return false;
 if(merged.length&&!window||applied&&!powers.length||zero&&changedMarks.length||changedMarks.some(mark=>!selected.includes(mark.tags.ATTACHED))
  ||new Set(a.marks.map(m=>m.id)).size!==a.marks.length)return false;
 for(const row of x.rows){const old=b.roster.find(r=>r.entityId===row.entityId),next=a.roster.find(r=>r.entityId===row.entityId),chosen=selected.includes(row.entityId);
  if(!old||!next||row.before.attack!==old.before.attack||row.before.health!==old.before.health||row.before.damage!==old.before.damage
   ||next.before.damage!==old.before.damage||next.before.attack<old.before.attack+(chosen?row.attack:0)||next.before.health<old.before.health+(chosen?row.health:0))return false;
  if(!chosen)continue;
  const prior=b.marks.filter(m=>m.tags.ATTACHED===row.entityId),own=marks.filter(m=>m.tags.ATTACHED===row.entityId),
   previous=row.previousMark?[row.previousMark]:row.previousMarks||[];
  if(prior.length!==previous.length)return false;
  let attack=0,health=0;
  for(const p of previous){
   const base=prior.find(m=>m.id===p.id),mark=a.marks.find(m=>m.id===p.id);
   if(!currentMark(base,row,x.cardId,x.context.playerId)||!currentMark(mark,row,x.cardId,x.context.playerId)
    ||base.tags.CREATOR!==p.creator||base.tags.TAG_SCRIPT_DATA_NUM_1!==p.attack||base.tags.TAG_SCRIPT_DATA_NUM_2!==p.health
    ||mark.tags.CREATOR!==p.creator)return false;
   const deltas=[mark.tags.TAG_SCRIPT_DATA_NUM_1-p.attack,mark.tags.TAG_SCRIPT_DATA_NUM_2-p.health];
   if(!deltas.every(integer)||keys.some((key,axis)=>{
    if(!deltas[axis])return false;
    const tag=mark.tagSources?.[key];
    if(x.cardId!=='BG28_888')return !_reqDataCurrentScriptSlots().currentUpdate(mark,key,b.watermark,a.watermark)
     ||applied&&!fromCast(tag);
    return !window||tag?.channel!=='PowerTaskList'||tag.line<=window.start||tag.line>=window.end;
   }))return false;
   attack+=deltas[0];health+=deltas[1];
  }
  for(const mark of own){const t=mark.tags,keys=['ENTITY_ID','CARDTYPE','ZONE','CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID','TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'];
   if(t.ENTITY_ID!==mark.id||t.CARDTYPE!=='ENCHANTMENT'||t.ZONE!=='PLAY'||t.CONTROLLER!==x.context.playerId||t.CREATOR!==x.sourceEntityId||t.CREATOR_DBID!==rules[x.cardId].dbfId
    ||!_reqDataCurrentScriptSlots().unused(mark,3)||!current.visible(mark,{types:['ENCHANTMENT'],zones:['PLAY']})||mark.tagSnapshot.line<=b.watermark
    ||keys.some(key=>!_reqDataCurrentScriptSlots().currentUpdate(mark,key,b.watermark,a.watermark))||!currentMark(mark,row,x.cardId,x.context.playerId)
    ||applied&&['TAG_SCRIPT_DATA_NUM_1','TAG_SCRIPT_DATA_NUM_2'].some(key=>!fromCast(mark.tagSources?.[key])))return false;
   attack+=t.TAG_SCRIPT_DATA_NUM_1;health+=t.TAG_SCRIPT_DATA_NUM_2;
  }
  // Multiple client marks or one merged mark are equivalent only when their
  // actual primary totals match. Extra body growth is independently verified.
  if(attack!==row.attack||health!==row.health)return false;
 }return true;
}
function buildCandidates({brain,ctx,action,entity,durationMs=1200}){
 if(!configs[entity.cardId]||action.kind!=='play'||action.entityId!==id(entity)||(action.targets||[]).length)return [];
 const memo=new WeakMap(),forecast=node=>{const picker=node.tribalPrimaryRandom??null,cached=memo.get(node);
  if(cached?.has(picker))return cached.get(picker);
  const source=node.hand?.find(e=>id(e)===id(entity)&&e.cardId===entity.cardId);if(!source)return null;
  const effects=require('../data/effects'),profile=effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,brain.cards),source);if(!profile||profile.executionReady===false)return null;
  const r=_reqEffectTransition().forecastSpellWithBoardTriggers(node,profile.effect,null,cid=>brain.card(cid),source,{cards:brain.cards});
  const value=r.nextState&&r.tribalRecipients?r:null;
  if(!memo.has(node))memo.set(node,new Map());memo.get(node).set(picker,value);return value;},initial=forecast(ctx);
 if(!initial||!initial.tribalRecipients.rows.some(r=>r.attack>0||r.health>0)&&!initial.events.some(e=>['permanent-stats','permanent-board-stats','permanent-board-attack'].includes(e.kind)&&(e.attack>0||e.health>0||e.attackEach>0||e.healthEach>0)))return [];
 const bind=node=>{const r=forecast(node),source=node.hand.find(e=>id(e)===id(entity));return r?{...action,cardId:entity.cardId,target:null,spellSource:'tavern',growthRouteIds:['observed-guide-spell-growth'],
  guideSpellExpected:require('./guide-spell-growth').spellExpectation(r,node,source,null),reason:'按当前类型和受益集合施放；结算后重新观测'}:null;};
 return [{action:bind(ctx),handEntity:id(entity),cost:0,utility:0,durationMs:require('./bounty-repeat').physicalPlayMs(initial.castCount??1,durationMs),terminal:true,modelBoundary:'tribal-primary-receipt-required',validate:node=>!!forecast(node),actionForState:bind,
  apply:(draft,node)=>{const r=forecast(node);return !!r&&require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:id(entity),allowKnownPrefix:true,prefix:'tribal-primary'});}}];
}
function validateAction(state,action,cardFor,cards=null){const x=action.guideSpellExpected?.tribalRecipients,ctx=runtime.fromState(state,cardFor),source=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 if(!x||!source||x.cardId!==action.cardId||x.sourceEntityId!==action.entityId||action.target!=null)return false;
 const effects=require('../data/effects'),profile=effects.withObservedBuffAmounts(effects.effectProfile(source.cardId,{getCard:cardFor}),source);if(!profile||profile.executionReady===false)return false;
 const result=_reqEffectTransition().forecastSpellWithBoardTriggers(ctx,profile.effect,null,cardFor,source,{cards});if(!result.nextState||!result.tribalRecipients)return false;
 return require('../shared/canonical').fingerprint(require('./guide-spell-growth').spellExpectation(result,ctx,source,null))===require('../shared/canonical').fingerprint(action.guideSpellExpected);
}
function rebindConfirmedTail(state, live, expected) {
 const {cards,cardFor}=state,ctx=state.recruitContextForActivation?.();
 const entity=ctx?.hand.find(e=>id(e)===live.entityId&&e.cardId===expected.cardId);
 if(!cards||!entity)return null;
 const [candidate]=buildCandidates({brain:{cards,card:cardFor},ctx,action:live,entity});
 if(!candidate)return null;
 const transition=_reqEffectTransition().applyCandidateTransition(ctx,candidate,{
  strict:true,cards,boardMax:ctx.boardMax,handMax:ctx.handMax,
 });
 if(!transition.nextState)return null;
 const action=require('./plan-commitment').bindRecruitActionReceipts(ctx,candidate,candidate.action,{cards});
 for(const key of ['playedCardStatsExpected','playedDragonGrowthExpected','statQuestExpected',
  'spendTrinketExpected','summonTrinketExpected','upgradeDiscountExpected']){
  if(transition[key])action[key]=transition[key];
  if(expected[key]&&!action[key])return null;
 }
 if(expected.playedCardStatsExpected?.scope==='represented-full-transition'
  &&action.playedCardStatsExpected?.scope!=='represented-full-transition')return null;
 return action;
}
function needsSubset(node,candidate){
 const action=candidate.action,expected=action?.guideSpellExpected;
 return !candidate.tribalSubsetBound&&action?.kind==='play'&&action.cardId==='BG28_888'
  &&expected?.tribalRecipients?.selectionMode==='unobserved-subset'&&Number.isSafeInteger(expected.castCount)
  &&expected.castCount>=1&&expected.castCount<=32;
}
function complete(node,candidate,options,transition){
 const result=require('./played-dragon-growth').complete(node,candidate,options,(ctx,bound)=>{
  const random=bound.playedDragonRandom;
  try{return transition({...ctx,...(random?{tribalPrimaryRandom:random}:{})},
   {...bound,tribalSubsetBound:true,...(random?{terminal:false,terminalForState:()=>false}:{})},options);
  }catch(error){if(!error.sdkBoundary)throw error;
   return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false}
    :{status:'observation-boundary',reason:error.message};}
 },null,[{family:'tribal-subset-native',entityId:candidate.action.entityId,cardId:candidate.action.cardId}]);
 const expected=result.playedCardStatsExpected??result.playedDragonGrowthExpected,worlds=result.admissibleOutcomes?.outcomes;
 if(expected&&worlds?.length){
  const identities=new Map(node.board.map(entity=>[String(id(entity)),id(entity)])),plans=worlds.map(state=>{
   const events=(state.transitionEvents||[]).slice(node.transitionEvents?.length??0).filter(event=>event.sourceId===String(candidate.action.entityId)
    &&event.sourceCardId===candidate.action.cardId&&event.primarySpellEffect&&event.trigger==='tribal-primary'),totals=new Map();
   if(!events.length||events.some(event=>!identities.has(String(event.targetId))||![event.attack,event.health].every(integer)))return null;
   for(const event of events){const entityId=identities.get(String(event.targetId)),prior=totals.get(entityId)??{entityId,attack:0,health:0};
    totals.set(entityId,{entityId,attack:prior.attack+event.attack,health:prior.health+event.health});}
   return [...totals.values()];
  });
  // Index i always belongs to the same complete frame and primary plan.
  // A union of recipients across casts is not a single Tea representative set.
  if(plans.every(Boolean)&&plans.length===expected.outcomes.length)expected.tribalPrimaryOutcomes=plans;
 }
 return {...result,...(result.admissibleOutcomes?{admissibleOutcomes:{...result.admissibleOutcomes,terminalObservation:true}}:{})};
}
module.exports={configs,definitionMatches,definitionsBound,recipients,inspect,apply,decorate,capture,verify,buildCandidates,validateAction,rebindConfirmedTail,needsSubset,complete};
