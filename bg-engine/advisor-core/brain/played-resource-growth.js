'use strict';
const _reqDataCurrentScriptSlots = () => require('../data/current-script-slots');
const _reqDataGuideRuleText = () => require('../data/guide-rule-text');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqDataCurrentEffectiveRaces = () => require('../data/current-effective-races');
const _reqDataCurrentActivity = () => require('../data/current-activity');
const plain=t=>String(t||'').replace(/<[^>]*>/g,'').replace(/\s/g,'');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const id=e=>e?.id??e?.entityId;
const nagaIds=new Set(['BG31_035','BG31_035_G']);
const nagaCyclistIds=new Set(['BG31_925','BG31_925_G']);
const nagaThresholdSlots=cardId=>nagaCyclistIds.has(cardId)?[2,4]:[2];
const ultravioletIds=new Set(['BG31_810','BG31_810_G']);
const elementalPlayIds=new Set(['BG32_846','BG32_846_G']);
const nagaQualityIds=new Set([...nagaIds,'BG31_924','BG31_924_G',...nagaCyclistIds]);
function elementalPlaySource(ctx,e,cardFor){
 const f=_modDataCardCatalog.records[e?.cardId],c=e&&cardFor(e.cardId),
  slots=_reqDataCurrentScriptSlots(),activity=_reqDataCurrentActivity(),
  pair=e&&[slots.read(e,1).value,slots.read(e,2).value];
 const golden=e?.cardId==='BG32_846_G';
 if(!elementalPlayIds.has(e?.cardId)||c?.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText||plain(c.text)!==`在你使用一张元素牌后，使你的元素获得+{0}/+{1}${golden?'，触发两次':''}。`
  ||!_reqDataCurrentVisibleState().visible(e,{types:['MINION'],zones:['PLAY']})||e.tags.CONTROLLER!==ctx.playerId
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false||!pair.every(integer)
  ||e.tags.CARDTEXT!=null&&!_reqDataGuideRuleText().exactVariants(c.text,e.tags).includes(e.tags.CARDTEXT))return null;
 return {family:'current-elemental-play-growth',entityId:id(e),cardId:e.cardId,attack:pair[0],health:pair[1],repeats:golden?2:1};
}
function stormSource(ctx,e,cardFor){
 if(!['BG36_352','BG36_352_G'].includes(e?.cardId)||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='PLAY'||e.tags.SILENCED||e.tags.DORMANT)return null;
 const c=cardFor(e.cardId),count=e.tags.TAG_SCRIPT_DATA_NUM_1,threshold=e.tags.TAG_SCRIPT_DATA_NUM_2,
  text=`在你使用{1}张元素牌后，获得酒馆中生命值最高的随从的${e.cardId.endsWith('_G')?'双倍':''}属性值。（还剩{0}张！）`;
 if(c?.id!==e.cardId||c.set!=='Battlegrounds'||c.type!=='Minion'||plain(c.text)!==text
  ||e.tags.CARDTEXT!=null&&!_reqDataGuideRuleText().exactVariants(c.text,e.tags).some(v=>plain(v)===plain(e.tags.CARDTEXT))
  ||!integer(count)||!integer(threshold)||count<1||count>threshold)return null;
 return {count,threshold,mult:e.cardId.endsWith('_G')?2:1};
}
function heldMurlocSource(ctx,e,cardFor){
 if(!['BG26_137','BG26_137_G'].includes(e?.cardId)||e.tags?.CONTROLLER!==ctx.playerId||e.tags.ZONE!=='HAND'||e.tags.SILENCED||e.tags.DORMANT)return null;
 const c=cardFor(e.cardId),text='当本牌在你手牌中时，在你使用一张鱼人牌后，获得+{0}/+{1}。',
  attack=e.tags.TAG_SCRIPT_DATA_NUM_1,health=e.tags.TAG_SCRIPT_DATA_NUM_2;
 if(c?.id!==e.cardId||c.set!=='Battlegrounds'||c.type!=='Minion'||plain(c.text)!==text
  ||e.tags.CARDTEXT!=null&&!_reqDataGuideRuleText().exactVariants(c.text,e.tags).some(v=>plain(v)===plain(e.tags.CARDTEXT))
  ||![attack,health].every(integer))return null;
 return {family:'held-murloc-play-growth',entityId:id(e),cardId:e.cardId,attack,health};
}
function typedOperatingResource(ctx,candidate,cards){
 const e=[...(ctx.hand||[]),...(ctx.shop||[])].find(e=>id(e)===candidate.action?.entityId&&e.cardId===candidate.addBoard?.cardId),
  card=e&&cards?.getCard?.(e.cardId,false),entryMechanics=new Set(['BATTLECRY','CHOOSE_ONE','MODULAR','MAGNETIC','DEATHRATTLE','BACON_SPELLCRAFT_ID']);
 if(candidate.action?.kind!=='play'||candidate.terminal||candidate.modelBoundary||!e||card?.type!=='Minion'
  ||card.set!=='Battlegrounds'||(card.mechanics||[]).some(k=>entryMechanics.has(k))
  ||e.tags.BATTLECRY||e.tags.CHOOSE_ONE||e.tags.MODULAR||e.tags.DEATHRATTLE)return false;
 // This also classifies an observed shop play already admitted through its
 // buy primitive. The planner must acquire it before any play or resale;
 // classifying that future slot grants no current ownership or input.
 const projected=e.tags.CONTROLLER===ctx.playerId&&e.tags.ZONE==='HAND'?e:
  {...e,tags:{...e.tags,CONTROLLER:ctx.playerId,ZONE:'HAND'}},
  types=playedTypeBinding(ctx,projected,cid=>cards.getCard(cid,false));
 if(!types)return false;
 const race=r=>types.races.some(t=>t===r||t==='ALL'),read=cid=>cards.getCard(cid,false);
 return race('ELEMENTAL')&&ctx.board.some(source=>{
  const binding=elementalPlaySource(ctx,source,read);
  return binding&&binding.attack+binding.health>0||!!stormSource(ctx,source,read);
 })||race('NAGA')&&ctx.board.some(source=>(nagaSource(ctx,source,read)?.amount??0)>0)
  ||race('MURLOC')&&ctx.hand.some(source=>{
   if(id(source)===id(e))return false;const binding=heldMurlocSource(ctx,source,read);
   return binding&&binding.attack+binding.health>0;
  });
}
function nagaTextMatches(cardId,text,tags,{allowUnknownAmount=false}={}){
 if(text==null)return true;
 const f=_modDataCardCatalog.records[cardId];if(!nagaIds.has(cardId)||!f)return false;
 const variants=[f.printed.templateText,...f.printed.templateText.split('@')];
 if(variants.some(template=>_reqDataGuideRuleText().exactVariants(template,tags).some(v=>plain(v)===plain(text))))return true;
 // Countdown rendering does not choose a different stat axis. If that
 // unrelated counter is absent, recognize digits without inferring its value.
 const amount=tags?.TAG_SCRIPT_DATA_NUM_2,counter=tags?.TAG_SCRIPT_DATA_NUM_3,progress=f.printed.templateText.split('@')[1],
  escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 if(!integer(amount)&&!allowUnknownAmount)return false;
 return [f.printed.templateText.split('@')[0],progress].filter(Boolean).some(template=>{
  let captured=false;
  const pattern=plain(template).split(/(\{[12]\})/).map(part=>part==='{1}'?integer(amount)?String(amount)
   :captured?'\\1':(captured=true,'([0-9]+)'):part==='{2}'?integer(counter)?String(counter):'[0-9]+':escape(part)).join('');
  return new RegExp('^'+pattern+'$').test(plain(text));
 });
}
function nagaSource(ctx,e,cardFor,{qualityOnly=false}={}){
 const f=_modDataCardCatalog.records[e?.cardId],c=e&&cardFor(e.cardId),t=e?.tags||{},
  amount=_reqDataCurrentScriptSlots().read(e,2).value,activity=_reqDataCurrentActivity();
 if(!(qualityOnly?nagaQualityIds:nagaIds).has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'
  ||c.text!==f.printed.templateText||!f.printed.scriptSlots.every((n,i)=>(c.scriptNums?.[i]??null)===n)
  ||!_reqDataCurrentVisibleState().visible(e,{types:['MINION'],zones:['PLAY']})||t.CONTROLLER!==ctx.playerId
  ||activity.read(e,'SILENCED').value!==false||activity.read(e,'DORMANT').value!==false||!qualityOnly&&!integer(amount)
  ||![t.CARDTEXT,e.cardText].every(text=>qualityOnly?qualityTextMatches(e.cardId,text,t):nagaTextMatches(e.cardId,text,t)))return null;
 return {family:qualityOnly?'naga-spell-quality-source':'current-naga-play-growth',entityId:id(e),cardId:e.cardId,amount:integer(amount)?amount:null,
  trigger:'played-naga-current-growth',scope:'current observed gain only; future every-three-spells increment unmodeled'};
}
function qualityTextMatches(cardId,text,tags){
 if(text==null)return true;
 if(!nagaQualityIds.has(cardId)&&!['BG31_924t','BG31_924_Gt'].includes(cardId))return false;
 const template=_modDataCardCatalog.records[cardId].printed.templateText,
  escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return [template,...template.split('@')].some(part=>{
  if(plain(part)===plain(text))return true;
  const captures=new Map();let count=0;
  const pattern=plain(part).split(/(\{[0-9]+\})/).map(s=>{
   const m=s.match(/^\{([0-9]+)\}$/);if(!m)return escape(s);
   const n=Number(m[1])+1,value=tags?.['TAG_SCRIPT_DATA_NUM_'+n];if(integer(value))return String(value);
   if(captures.has(n))return '\\'+captures.get(n);
   captures.set(n,++count);return '([0-9]+)';
  }).join('');return new RegExp('^'+pattern+'$').test(plain(text));
 });
}
function nagaProgressFromText(e){
 const text=e?.tags?.CARDTEXT,match=plain(text).match(/施放([0-2])\/3个法术即可提升/);
 return match&&_reqDataCurrentVisibleState().currentTag(e,'CARDTEXT')&&qualityTextMatches(e.cardId,text,e.tags)
  ?Number(match[1]):null;
}
function projectNagaCounters(result,sources,before,cardFor){
 if(!sources.length||!result.nextState)return result;
 const slots=_reqDataCurrentScriptSlots(),known=[],unpriced=[];let board=result.nextState.board;
 for(const source of sources){
  const old=before.board.find(e=>id(e)===source.entityId&&e.cardId===source.cardId),
   next=board.find(e=>id(e)===source.entityId&&e.cardId===source.cardId),progress=slots.read(old,3).value??nagaProgressFromText(old);
  const threshold=slots.read(old,1).value;
  if(!next||threshold!==3||!integer(progress)||progress>=2){
   const pair=next&&threshold===3&&progress===2&&nagaQualityIds.has(source.cardId)
    &&before.mode==='solo'&&(before.clientBuild??before.game?.clientBuild)===260747
    ?nagaThresholdSlots(source.cardId).map(n=>slots.read(old,n).value):null;
   unpriced.push(pair?.every(integer)?{...source,thresholdBefore:{progress,pair}}:source);
   continue;
  }
  const after=progress+1,render=text=>typeof text==='string'?text.replace('施放'+progress+'/3个法术','施放'+after+'/3个法术'):text;
  known.push({family:'naga-spell-countdown',entityId:source.entityId,cardId:source.cardId,owner:before.playerId,
   beforeProgress:progress,afterProgress:after,threshold:3,casts:1});
  board=board.map(e=>id(e)!==source.entityId?e:{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_3:after,
   ...(e.tags.CARDTEXT!=null?{CARDTEXT:render(e.tags.CARDTEXT)}:{})},scriptDataNum3:after,
   ...(e.cardText!=null?{cardText:render(e.cardText)}:{})});
 }
 return {...result,nextState:{...result.nextState,board},nagaCounterSources:known,
  events:[...(result.events||[]),...known.map(s=>({kind:'naga-spell-countdown',sourceEntityId:s.entityId,sourceCardId:s.cardId,
   targetId:s.entityId,before:s.beforeProgress,after:s.afterProgress,attack:0,health:0}))],
  ...(unpriced.length?{status:'observation-boundary',knownPrefix:true,nagaQualitySources:unpriced,
   reasons:[...new Set([...(result.reasons||[]),'naga-spell-quality-update-requires-observation'])]}:{})};
}
function captureNagaThreshold(state,action){
 const ledger=state.parser.lifeResourceLedger(),current=_reqDataCurrentVisibleState(),slots=_reqDataCurrentScriptSlots(),
  activity=_reqDataCurrentActivity(),expected=action.guideSpellExpected.nagaThresholdSources;
 const actors=expected.flatMap(source=>{
  const row=state.entities.get(source.entityId);
  if(row?.cardId!==source.cardId||!current.visible(row,{zones:['PLAY']})||row.tags.CONTROLLER!==state.humanPlayer()?.playerId
   ||activity.read(row,'SILENCED').value!==false||activity.read(row,'DORMANT').value!==false)return [];
  return [{entityId:row.id,cardId:row.cardId,owner:row.tags.CONTROLLER,threshold:slots.read(row,1).value,
   progress:slots.read(row,3).value??nagaProgressFromText(row),pair:nagaThresholdSlots(row.cardId).map(n=>slots.read(row,n).value),
   sources:Object.fromEntries([...nagaThresholdSlots(row.cardId),3].map(n=>'TAG_SCRIPT_DATA_NUM_'+n)
    .concat('CARDTEXT').map(tag=>[tag,row.tagSources?.[tag]]))}];
 });
 const frames=ledger.identityFrames.filter(f=>f.nagaThresholdSource&&expected.some(source=>source.entityId===f.entityId));
 return {line:state.parser.lineNumber,streamId:ledger.streamId,epoch:ledger.epoch,lost:ledger.lost,actors,frames,
  moves:structuredClone(state.entities.get(action.entityId)?.zoneTransitions??[])};
}
function observeNagaThreshold(action,before,after){
 const expected=action.guideSpellExpected?.nagaThresholdSources,a=before?.nagaThresholdProof,b=after?.nagaThresholdProof;
 const receipt={status:'unobserved',sources:[],trainingLabel:false};
 if(!expected?.length||!a||!b||a.lost||b.lost||a.streamId!==b.streamId||a.epoch!==b.epoch
  ||!require('./hand-known-spells').consumedFromHand(action,before,after))return receipt;
 const owner=action.guideSpellExpected.castContext.playerId,root=f=>f.type==='PLAY'&&f.entityId===action.entityId
  &&f.cardId===action.cardId&&f.owner===owner&&(f.targetId||null)===(action.target??null)&&f.channel==='PowerTaskList'&&f.line>a.line;
 for(const source of expected){
  const matches=row=>row.entityId===source.entityId&&row.cardId===source.cardId&&row.owner===owner;
  const prior=a.actors.find(matches),next=b.actors.find(matches),base=source.thresholdBefore;
  if(!prior||!next||prior.threshold!==3||next.threshold!==3||prior.progress!==base.progress||next.progress!==0
   ||!prior.pair.every((n,i)=>n===base.pair[i])||!next.pair.every((n,i)=>integer(n)&&n>=prior.pair[i])
   ||!next.pair.some((n,i)=>n>prior.pair[i]))continue;
  const frames=b.frames.filter(f=>matches(f)&&f.completed&&f.channel==='PowerTaskList'
   &&f.completedAtSource.channel==='PowerTaskList'&&f.completedAtSource.line<=b.line&&f.parents.some(root));
  if(frames.length!==1)continue;
  const [frame]=frames,play=frame.parents.find(root),inFrame=tag=>next.sources?.[tag]?.channel==='PowerTaskList'
   &&next.sources[tag].line>frame.line&&next.sources[tag].line<=frame.completedAtSource.line;
  const changedAxes=nagaThresholdSlots(source.cardId).filter((_,i)=>next.pair[i]!==prior.pair[i]);
  if(!(inFrame('TAG_SCRIPT_DATA_NUM_3')||inFrame('CARDTEXT'))
   ||!changedAxes.every(n=>inFrame('TAG_SCRIPT_DATA_NUM_'+n))
   ||!b.moves.some(row=>row.from==='HAND'&&row.to!=='HAND'&&row.channel==='PowerTaskList'
    &&row.line>a.line&&row.causes.some(f=>f.frameId===play.frameId)))continue;
  receipt.sources.push({entityId:source.entityId,cardId:source.cardId,frameId:frame.frameId,
   beforeProgress:prior.progress,afterProgress:next.progress,beforePair:prior.pair,afterPair:next.pair});
 }
 receipt.status=receipt.sources.length===expected.length?'confirmed':receipt.sources.length?'partial':'unobserved';
 return receipt;
}
function verifyNagaCounter(source,a,b,owner,casts){
 const slots=_reqDataCurrentScriptSlots();
 return source?.family==='naga-spell-countdown'&&nagaQualityIds.has(source.cardId)&&source.owner===owner
  &&source.threshold===3&&source.casts===casts&&integer(casts)&&casts>0&&integer(source.beforeProgress)
  &&source.afterProgress===source.beforeProgress+casts&&source.afterProgress<3
  &&[[a,source.beforeProgress],[b,source.afterProgress]].every(([row,progress])=>row?.id===source.entityId&&row.cardId===source.cardId
   &&row.controller===owner&&row.zone==='PLAY'&&row.cardType==='MINION'&&!row.silenced&&!row.dormant
   &&slots.captured(row,1)===3&&(slots.captured(row,3)??row.nagaSpellProgress)===progress
   &&qualityTextMatches(row.cardId,row.cardText,row.scriptData))
  &&[2,4].every(n=>slots.captured(a,n)===slots.captured(b,n));
}
function validatePlayedAction(state,action,cardFor){
 const sources=action.resourceGrowthExpected?.sources||[];
 const expectedType=action.resourceGrowthExpected?.playedType;
 if(expectedType&&!require('node:util').isDeepStrictEqual(expectedType,capturePlayedType(state,action,cardFor)))return false;
 const elemental=sources.filter(s=>s.family==='current-elemental-play-growth');
 const storms=sources.filter(s=>s.trigger==='played-elemental-countdown');
 if(elemental.length||storms.length){
  const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
  if(action.kind!=='play'||!ctx)return false;
  const source=s=>ctx.board.find(e=>id(e)===s.entityId&&e.cardId===s.cardId);
  if(!elemental.every(s=>require('node:util').isDeepStrictEqual(s,elementalPlaySource(ctx,source(s),cardFor)))
   ||!storms.every(s=>{
    const current=stormSource(ctx,source(s),cardFor);
    return current&&current.count===s.countBefore&&current.threshold===s.threshold;
   }))return false;
 }
 const nagas=sources.filter(s=>s.family==='current-naga-play-growth');
 if(!nagas.length)return true;
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),played=ctx?.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),
  types=played&&_reqDataCurrentEffectiveRaces().read(played,ctx,cardFor);
 return action.kind==='play'&&!!types&&types.races.some(r=>r==='NAGA'||r==='ALL')&&nagas.every(s=>{
  const current=nagaSource(ctx,ctx.board.find(e=>id(e)===s.entityId&&e.cardId===s.cardId),cardFor);
  return current&&current.amount===s.amount;
 });
}
function playedTypeBinding(ctx,entity,cardFor){
 if(!entity||entity.tags?.CONTROLLER!==ctx.playerId||entity.tags.CARDTYPE!=='MINION'||!['HAND','PLAY'].includes(entity.tags.ZONE))return null;
 const types=_reqDataCurrentEffectiveRaces().read(entity,ctx,cardFor);
 return types?{entityId:id(entity),cardId:entity.cardId,owner:ctx.playerId,context:_reqSpellRuntimeContext().stamp(ctx),...types}:null;
}
function capturePlayedType(state,action,cardFor){
 if(typeof cardFor!=='function')return null;
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),entity=ctx&&[...ctx.hand,...ctx.board].find(e=>id(e)===action.entityId&&e.cardId===action.cardId);
 return ctx&&playedTypeBinding(ctx,entity,cardFor);
}
function nativeSources(node,candidate,cards){
 const action=candidate.actionForState?candidate.actionForState(node):candidate.action;
 if(action?.kind!=='play')return [];
 const played=node.hand.find(e=>id(e)===action.entityId&&e.cardId===action.cardId),read=cid=>cards?.getCard?.(cid,false),
  card=played&&read(played.cardId),types=played&&playedTypeBinding(node,played,read);
 if(card?.type!=='Minion'||card.set!=='Battlegrounds'||!types?.races.some(r=>r==='ELEMENTAL'||r==='ALL'))return [];
 return node.board.flatMap(source=>{
  const binding=stormSource(node,source,read);
  return binding?.count===1?[{family:'played-storm-native-stats',entityId:id(source),cardId:source.cardId,
   owner:node.playerId,...binding}]:[];
 });
}
function applyPlayedResources(before,draft,candidate,{cards,random=null,nativeStats=true}){
 const events=[],sources=[],reasons=[],action=candidate.action||{},p=before.playerId;
 if(action.kind!=='play')return {events,sources,reasons};
 const played=before.hand.find(e=>id(e)===action.entityId),card=cards?.getCard?.(played?.cardId,false);
 const countedNagas=new Set((action.guideSpellExpected?.sources||[]).filter(s=>s.family==='naga-spell-countdown').map(s=>s.entityId));
 if(['SPELL','BATTLEGROUND_SPELL'].includes(played?.tags?.CARDTYPE)&&played.tags.CONTROLLER===p
  &&before.board.some(e=>nagaQualityIds.has(e.cardId)&&!e.tags?.SILENCED&&!e.tags?.DORMANT&&!countedNagas.has(id(e)))){
  // Preserve the known spell primary, then reobserve the quality counter.
  // The missing every-three-spells increment must not leave a stale source
  // parameter masquerading as a complete continuation after this cast.
  reasons.push('naga-spell-quality-update-requires-observation');
 }
 if(played?.tags?.CARDTYPE!=='MINION'||played.tags.CONTROLLER!==p||card?.type!=='Minion'||card.set!=='Battlegrounds')return {events,sources,reasons};
 if(nagaIds.has(played.cardId))reasons.push('naga-self-entry-and-future-quality-require-observation');
 if(ultravioletIds.has(played.cardId))reasons.push('ultraviolet-self-entry-growth-requires-observation');
 if(elementalPlayIds.has(played.cardId))reasons.push('elemental-play-growth-self-entry-requires-observation');
 const active=e=>e.tags?.CONTROLLER===p&&!e.tags.SILENCED&&!e.tags.DORMANT;
 const typeSources=new Set([...nagaIds,...ultravioletIds,...elementalPlayIds,'BG31_177','BG31_177_G','BG36_352','BG36_352_G','BG36_851','BG36_851_G']),
  relevant=before.board.some(e=>typeSources.has(e.cardId)&&active(e))
   ||before.hand.some(e=>['BG26_137','BG26_137_G'].includes(e.cardId)&&active(e)&&draft.hand.some(n=>id(n)===id(e))),
  playedType=relevant?playedTypeBinding(before,played,cid=>cards.getCard(cid,false)):null,
  race=r=>!!playedType?.races.some(x=>x===r||x==='ALL');
 if(relevant&&!playedType)reasons.push('played-resource-current-type-unobserved');
 const bound=(e,text)=>{
  const c=cards.getCard(e.cardId,false);return c?.id===e.cardId&&c.set==='Battlegrounds'&&c.type==='Minion'
   &&plain(c.text)===text&&(e.tags.CARDTEXT==null||_reqDataGuideRuleText().exactVariants(c.text,e.tags)
    .some(rendered=>plain(rendered)===plain(e.tags.CARDTEXT)));
 };
 const buff=(zone,e,a,h,source,trigger)=>{
  if(![a,h,e.tags.ATK,e.tags.HEALTH,e.tags.ATK+a,e.tags.HEALTH+h].every(integer))return false;
  draft[zone]=draft[zone].map(x=>id(x)!==id(e)?x:{...x,tags:{...x.tags,ATK:x.tags.ATK+a,HEALTH:x.tags.HEALTH+h}});
  events.push({kind:'permanent-stats',zone,targetId:id(e),sourceEntityId:id(source),sourceCardId:source.cardId,attack:a,health:h,trigger});return true;
 };
 const grant=(source,operations,trigger)=>{
  if(!operations.length)return null;
  // The native primitive owns each real grant and mutates the full draft,
  // including stat listeners, quests, hand resources and global state.
  const native=require('./sdk-end-turn').project(draft,source,{cards,projectedOrder:true,random,primaryStatSequence:operations});
  if(native.status!=='modeled')return {...native,events:[...events,...(native.events||[])],sources,reasons};
  events.push(...native.events.map(event=>({...event,
   ...(Object.hasOwn(event,'attack')||Object.hasOwn(event,'health')?{kind:event.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'}:{}),
   sourceEntityId:event.sourceEntityId??id(source),sourceCardId:event.sourceCardId??source.cardId,trigger})));
  reasons.push(...native.unpriced||[]);
  return null;
 };
 if(race('MECH')){
  const interpreters=require('./magnetic-effects').interpreter.inspect(before,cid=>cards.getCard(cid,false));
  if(!interpreters)reasons.push('played-mech-interpreter-state-unobserved');
  else if(!action.magneticExpected)for(const s of interpreters.sources){
   const source=before.board.find(e=>id(e)===s.entityId),target=draft.board.find(e=>id(e)===id(played));
   if(target){
    const failure=grant(source,[{targetId:id(target),targetZone:'BOARD',attack:s.attack,health:s.health}],'played-mech-interpreter');
    if(failure)return failure;
    sources.push(s);
   }
  }
 }
 if(race('MURLOC'))for(const old of before.hand){
  if(!['BG26_137','BG26_137_G'].includes(old.cardId)||!active(old)||!draft.hand.some(e=>id(e)===id(old)))continue;
  const binding=heldMurlocSource(before,old,cid=>cards.getCard(cid,false));
  if(!binding){reasons.push('held-bream-rule-or-amount-unverified');continue;}
  const failure=grant(old,[{targetId:id(old),targetZone:'HAND',attack:binding.attack,health:binding.health}],'held-murloc-play');
  if(failure)return failure;
  sources.push(binding);
 }
 for(const source of before.board.filter(e=>active(e)&&draft.board.some(n=>id(n)===id(e)&&n.cardId===e.cardId&&active(n)))){
  if(race('ELEMENTAL')&&elementalPlayIds.has(source.cardId)){
   const binding=elementalPlaySource(before,source,cid=>cards.getCard(cid,false)),
    recipients=draft.board.map(e=>({e,types:_reqDataCurrentEffectiveRaces().read(e,draft,cid=>cards.getCard(cid,false))}));
   if(!binding||recipients.some(r=>!r.types)){reasons.push('elemental-play-current-source-or-recipient-types-unobserved');continue;}
   const targets=recipients.filter(({types})=>types.races.some(r=>r==='ELEMENTAL'||r==='ALL')),
    operations=Array.from({length:binding.repeats},()=>targets.map(({e})=>({targetId:id(e),targetZone:'BOARD',
     attack:binding.attack,health:binding.health}))).flat();
   const failure=grant(source,operations,'played-elemental-current-growth');
   if(failure)return failure;
   sources.push(binding);
  }
  if(race('ELEMENTAL')&&ultravioletIds.has(source.cardId))reasons.push('ultraviolet-current-growth-refresh-requires-observation');
  if(nagaIds.has(source.cardId)){
   if(!playedType){reasons.push('played-naga-current-type-unobserved');continue;}
   if(race('NAGA')){
    const boundSource=nagaSource(before,source,cid=>cards.getCard(cid,false));
    if(!boundSource){reasons.push('played-naga-current-source-or-amount-unobserved');continue;}
    const failure=grant(source,[{targetId:id(source),targetZone:'BOARD',attack:boundSource.amount,health:boundSource.amount}],'played-naga-current-growth');
    if(failure)return failure;
    sources.push(boundSource);
   }
  }
  if(race('ELEMENTAL')&&['BG36_352','BG36_352_G'].includes(source.cardId)){
   const binding=stormSource(before,source,cid=>cards.getCard(cid,false));
   if(!binding){reasons.push('storm-live-countdown-unverified');continue;}
   const {count,threshold,mult}=binding;
   if(count===1){
    const shop=draft.shop.filter(e=>e.tags?.CARDTYPE==='MINION');
    if(shop.some(e=>!integer(e.tags.ATK)||!integer(e.tags.HEALTH))){reasons.push('storm-shop-stats-unobserved');continue;}
    const max=Math.max(...shop.map(e=>e.tags.HEALTH)),targets=shop.filter(e=>e.tags.HEALTH===max);
    if(targets.length){
     const differentAttack=new Set(targets.map(e=>e.tags.ATK)).size>1;
     if(nativeStats){
      let target=targets[0];
      if(differentAttack)try{target=require('./sdk-end-turn').pickProjected(targets,random,{probabilityKnown:false});}
      catch(error){
       if(!error.sdkBoundary)throw error;
       return error.choiceCount?{status:'random-branch',choiceCount:error.choiceCount,probabilityKnown:false,events,sources,reasons}
        :{status:'observation-boundary',reason:error.message,events,sources,reasons};
      }
      const failure=grant(source,[{targetId:id(source),targetZone:'BOARD',attack:target.tags.ATK*mult,health:max*mult}],
       'storm-observed-shop');
      if(failure)return failure;
     }else{
      const a=Math.min(...targets.map(e=>e.tags.ATK))*mult,h=max*mult;
      if(!buff('board',draft.board.find(e=>id(e)===id(source)),a,h,source,'storm-observed-shop'))reasons.push('storm-beneficiary-unobserved');
      reasons.push('storm-native-stats-require-observation');
      if(differentAttack)reasons.push('storm-equal-health-choice-requires-observation');
     }
    }
   }
   const nextCount=count===1?threshold:count-1;
   const render=text=>typeof text==='string'?text.replace('还剩'+count+'张','还剩'+nextCount+'张'):text;
   draft.board=draft.board.map(e=>id(e)!==id(source)?e:{...e,tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:nextCount,
    ...(e.tags.CARDTEXT!=null?{CARDTEXT:render(e.tags.CARDTEXT)}:{})},scriptDataNum1:nextCount,...(e.cardText!=null?{cardText:render(e.cardText)}:{})});
   sources.push({entityId:id(source),cardId:source.cardId,trigger:'played-elemental-countdown',countBefore:count,countAfter:nextCount,threshold});
  }
  if(race('MECH')&&['BG36_851','BG36_851_G'].includes(source.cardId)){
   const card=cards.getCard(source.cardId,false),text=plain(card?.text),slots=_reqDataCurrentScriptSlots(),
    a=slots.read(source,2).value,h=text.includes('{1}/{2}')?slots.read(source,3).value:a;
   if(!['每当你使用一张机械牌，对其磁力吸附一个{1}/{1}的卫星并提升此效果。','每当你使用一张机械牌，对其磁力吸附一个{1}/{2}的卫星并提升此效果。'].includes(text)
    ||!bound(source,text)||![a,h].every(integer)){reasons.push('spark-current-satellite-unobserved');continue;}
   const hostId=action.magneticExpected?.host?.id??id(played);
   const r=require('./magnetic-effects').attach(draft,{hostId,attack:a,health:h,sourceCardId:'BG31_171t',sourceEntityId:id(source)},cid=>cards.getCard(cid,false),{cards,random,nativeStats});
   if(r?.status&&r.status!=='modeled')return {...r,events,sources,reasons};
   if(r){if(r.events)events.push(...r.events.map(e=>({...e,kind:e.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats',
    sourceEntityId:e.sourceEntityId??id(source),trigger:'spark-current-satellite-native'})));
   else {events.push({kind:'permanent-stats',zone:'board',targetId:hostId,sourceEntityId:id(source),sourceCardId:source.cardId,attack:r.attack,health:r.health,trigger:'spark-current-satellite'});
    events.push(...(r.countGrowth||[]).filter(e=>e.targetId!==hostId).map(e=>({...e,kind:'permanent-stats',
     sourceEntityId:id(source),sourceCardId:source.cardId,trigger:'magnetic-count-growth'})));
    events.push(...(r.copies||[]).map(e=>({...e,kind:'permanent-stats',sourceEntityId:e.targetId,
     sourceCardId:e.targetCardId,trigger:'beatboxer-magnetic-copy'})));}
    reasons.push(...r.unpriced||[]);
    sources.push(...r.interpreters?.sources||[],...r.globalRepeat?.sources||[]);}
   const rule=require('../data/minion-mechanisms.json').rules.BG36_851,
    nextPair=rule.effects.find(effect=>effect.operation==='increase-source-effect'),
    standard=source.cardId==='BG36_851'&&card.dbfId===rule.dbfId&&card.text===rule.sourceText
     &&a>=2&&a===h&&a%2===0&&!action.magneticExpected&&r?.repeats===1&&r.exact;
   if(!standard){reasons.push('spark-next-increment-requires-observation');continue;}
   const nextAttack=a+nextPair.increments.attack,nextHealth=h+nextPair.increments.health,
    render=text=>typeof text==='string'?text.replace(`${a}/${h}`,`${nextAttack}/${nextHealth}`):text;
   draft.board=draft.board.map(e=>id(e)!==id(source)?e:{...e,tags:{...e.tags,
    TAG_SCRIPT_DATA_NUM_2:nextAttack,TAG_SCRIPT_DATA_NUM_3:nextHealth,
    ...(e.tags.CARDTEXT!=null?{CARDTEXT:render(e.tags.CARDTEXT)}:{})},scriptDataNum2:nextAttack,scriptDataNum3:nextHealth,
    ...(e.cardText!=null?{cardText:render(e.cardText)}:{})});
   sources.push({family:'spark-satellite-step',entityId:id(source),cardId:source.cardId});
  }
 }
 return {events,sources,reasons,...(playedType?{playedType}:{})};
}
module.exports={applyPlayedResources,nativeSources,stormSource,nagaIds,nagaQualityIds,nagaSource,nagaTextMatches,qualityTextMatches,validatePlayedAction,capturePlayedType,typeBinding:playedTypeBinding,heldMurlocSource,typedOperatingResource,projectNagaCounters,verifyNagaCounter,nagaProgressFromText,captureNagaThreshold,observeNagaThreshold};
