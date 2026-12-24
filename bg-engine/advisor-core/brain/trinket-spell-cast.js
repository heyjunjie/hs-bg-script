'use strict';
const _reqGeneratedTavernCast = () => require('./generated-tavern-cast');
const _reqTrinketSpecialists = () => require('./trinket-specialists');
const _reqTrinketGemCountdown = () => require('./trinket-gem-countdown');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqAutomaticGemBattlecry = () => require('./automatic-gem-battlecry');
const _reqUndeadPlayerBonus = () => require('./undead-player-bonus');

// Recruit-side adaptation of the frozen spell-trigger trinket rules. The SDK
// implementations are combat callbacks; recruit uses the currently observed
// source slots/recipients and the shared native stat/deity primaries. The
// native Flippers hand grant is direct and does not fire board stat callbacks.
const facts=require('../data/card-catalog.json').records;
const slots=require('../data/current-script-slots');
const rune=_reqTrinketSpecialists().runeOfTransmutation;
const forestQuality=require('./forest-spell-quality');
let _sts;
const stsMod=()=>_sts??(_sts=require('./spell-trigger-source'));
const id=e=>e?.id??e?.entityId;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
const RULES=Object.freeze({
 BG30_MagicItem_422:'targeted',BG30_MagicItem_422t:'targeted',
 BG35_MagicItem_710:'pirates',BG35_MagicItem_923:'all',
 BG36_MagicItem_800:'all-shop',
 BG32_MagicItem_893:'leftmost',BG32_MagicItem_281:'typeless',
 BG36_MagicItem_404:'deity',BG36_MagicItem_404t:'deity',
 BG30_MagicItem_548:'spellcraft-shields',
 BG30_MagicItem_547:'undead-global',BG30_MagicItem_547t:'undead-global',
 BG36_MagicItem_820:'scouts',BG32_MagicItem_808:'gem-countdown',BG32_MagicItem_808t:'gem-countdown',
 BG35_MagicItem_925:'generated-spellcraft',
 BG32_MagicItem_930:'spell-resource-countdown',
 BG36_MagicItem_211:'reflected-friendly-spell',
 BG32_MagicItem_801:'quality-countdown',BG32_MagicItem_801t:'quality-countdown',
 BG36_MagicItem_307:'targeted-gold-countdown',
 [rune.ID]:'spell-replacement-countdown',
 BG36_MagicItem_409:'spell-replacement-countdown',
});
function inspect(entity,owner,cardFor){
 if(forestQuality.IDS.has(entity?.cardId))return forestQuality.inspect(entity,owner,cardFor);
 if(entity?.cardId===_reqGeneratedTavernCast().reflected.ID)return _reqGeneratedTavernCast().inspect(entity,owner,cardFor);
 if(entity?.cardId===_reqTrinketSpecialists().trinketSpellResource.ID)return _reqTrinketSpecialists().trinketSpellResource.inspect(entity,owner,cardFor);
 if(entity?.cardId===_reqGeneratedTavernCast().ID)return _reqGeneratedTavernCast().inspect(entity,owner,cardFor);
 if(_reqTrinketGemCountdown().IDS.has(entity?.cardId))return _reqTrinketGemCountdown().inspect(entity,owner,cardFor);
 const cardId=entity?.cardId,rule=RULES[cardId],f=facts[cardId],card=cardFor(cardId);
 if(!rule||!f||card?.id!==cardId||card.dbfId!==f.identity.dbfId||card.type!=='Battleground_trinket'
  ||card.set!=='Battlegrounds'||plain(card.text)!==plain(f.printed.templateText??f.printed.text)
  ||f.printed.scriptSlots.some((n,i)=>(card.scriptNums?.[i]??null)!==n)
  ||!integer(id(entity))||id(entity)<=0||entity.tags?.CONTROLLER!==owner
  ||entity.tags.ZONE!=='PLAY'||entity.tags.CARDTYPE!=='BATTLEGROUND_TRINKET')return null;
 if(rule==='targeted-gold-countdown'){
  const remaining=slots.read(entity,1).value,hasThreshold=f.printed.scriptSlots[1]!=null,
   threshold=hasThreshold?slots.read(entity,2).value:f.printed.scriptSlots[0],
   render=String(card.text).replaceAll('{0}',String(remaining)).replaceAll('{1}',String(threshold));
  if(!_reqDataCurrentVisibleState().visible(entity,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||entity.tags.SILENCED||entity.tags.DORMANT||!integer(threshold)||threshold<1||!integer(remaining)||remaining<1||remaining>threshold
   ||!slots.unused(entity,hasThreshold?3:2)
   ||[entity.tags.CARDTEXT,entity.cardText].some(t=>t!=null&&![plain(card.text),plain(render)].includes(plain(t))))return null;
  return {family:'trinket-targeted-gold',entityId:id(entity),cardId,owner,zone:'PLAY',cardType:'BATTLEGROUND_TRINKET',
   rule,callbackPhase:callbackPhase(rule),remainingBefore:remaining,threshold,text:card.text};
 }
 if(rule==='spell-replacement-countdown'){
  const physicalOnly=cardId==='BG36_MagicItem_409',threshold=physicalOnly?slots.read(entity,2).value:rune.CASTS,
   remaining=slots.read(entity,1).value,render=String(card.text).replaceAll('{0}',String(remaining)).replaceAll('{1}',String(threshold)),
   layout=require('../data/current-trinket-script-metadata').inspect(entity);
  if(!_reqDataCurrentVisibleState().visible(entity,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
   ||entity.tags.SILENCED||entity.tags.DORMANT||physicalOnly&&threshold!==10
   ||!physicalOnly&&(card.spellSchool!=='LESSER_TRINKET'||entity.tags.TAG_SCRIPT_DATA_NUM_2!=null&&slots.read(entity,2).value!==0)
   ||!integer(remaining)||remaining<1||remaining>threshold||!layout
   ||[entity.tags.CARDTEXT,entity.cardText].some(t=>t!=null&&![plain(card.text),plain(render)].includes(plain(t))))return null;
  return {family:'trinket-spell-replacement',entityId:id(entity),cardId,owner,zone:'PLAY',cardType:'BATTLEGROUND_TRINKET',
   rule,callbackPhase:callbackPhase(rule),remainingBefore:remaining,threshold,...(physicalOnly?{physicalOnly:true}:{}),text:card.text};
 }
 const attack=rule==='typeless'?4:rule==='undead-global'?(cardId==='BG30_MagicItem_547t'?2:1):slots.read(entity,1).value,
  health=rule==='typeless'?4:rule==='undead-global'?0:slots.read(entity,2).value;
 if(![attack,health].every(integer))return null;
 const render=String(card.text).replace(/\{(\d+)\}/g,(_,n)=>String(slots.read(entity,Number(n)+1).value));
 if(entity.tags.CARDTEXT!=null&&![plain(card.text),plain(render)].includes(plain(entity.tags.CARDTEXT)))return null;
 return {family:'trinket-spell-growth',entityId:id(entity),cardId,owner,zone:'PLAY',
  cardType:'BATTLEGROUND_TRINKET',rule,callbackPhase:callbackPhase(rule),attack,health,text:card.text};
}
function applicable(rule,source,targetId,spell,cardFor,board,shop){
 if(rule==='targeted-gold-countdown')return [...board||[],...shop||[]].some(e=>id(e)===targetId&&e.tags?.CARDTYPE==='MINION'&&e.tags.ZONE==='PLAY');
 if(rule==='quality-countdown')return source==='tavern';
 if(rule==='reflected-friendly-spell')return (board||[]).some(e=>id(e)===targetId);
 if(['spellcraft-shields','generated-spellcraft'].includes(rule))return cardFor(spell.cardId)?.spellSchool==='SPELLCRAFT';
 return rule==='targeted'?targetId!=null:['pirates','all-shop','leftmost','typeless','deity','undead-global','scouts'].includes(rule)?source==='tavern':true;
}
// In pinned castTavernSpell both stages follow the primary, with all
// onTavernSpellCast listeners before afterTavernSpellCast listeners.
const callbackPhase=rule=>['targeted','targeted-gold-countdown','all','scouts','generated-spellcraft'].includes(rule)?'onTavernSpellCast':'afterTavernSpellCast';
function applyDirectHandStats(state,recipientIds,{attack,health}){
 const ids=new Set(recipientIds);state.hand=(state.hand||[]).map(e=>!ids.has(id(e))?e:{...e,tags:{...e.tags,ATK:e.tags.ATK+attack,HEALTH:e.tags.HEALTH+health}});
}
function setSailTotals(entity){
 if(!Array.isArray(entity?.enchantments))return null;
 const marks=entity.enchantments.filter(e=>e.cardId==='BG35_MagicItem_710e');
 if(marks.some(e=>![e.tagScriptDataNum1,e.tagScriptDataNum2].every(integer)))return null;
 return marks.reduce((pair,e)=>[pair[0]+e.tagScriptDataNum1,pair[1]+e.tagScriptDataNum2],[0,0]);
}
function setSailExpectation(before,after){
 return (before.board||[]).flatMap(e=>{
  const next=after.board.find(n=>id(n)===id(e)&&n.cardId===e.cardId),a=setSailTotals(e),b=setSailTotals(next);
  return a&&b&&(a[0]!==b[0]||a[1]!==b[1])?[{entityId:id(e),cardId:e.cardId,before:a,after:b}]:[];
 });
}
function verifySetSail(expected,before,after){
 return expected.every(p=>{
  const a=before?.find(e=>e?.id===p.entityId&&e.cardId===p.cardId),b=after?.find(e=>e?.id===p.entityId&&e.cardId===p.cardId);
  return require('node:util').isDeepStrictEqual(setSailTotals(a),p.before)&&require('node:util').isDeepStrictEqual(setSailTotals(b),p.after);
 });
}
function apply(before,result,{spell,targetId,cardFor,effect,cards=null,phase=null,random=null,skipNative=false,castInputEntityId=null,castIndex=0}){
 if(!result?.nextState||result.status!=='deterministic')return result;
 const owner=before.playerId,kind=stsMod().spellTriggerSource(spell,cardFor);
 let state=result.nextState,events=[...(result.events||[])],boardOrder=result.boardOrder,gemStrength=null;const applied=[],nestedCastResults=[],spellGeneratedResources=[];
 const boundary=reason=>({...result,nextState:state,events,trinketCastSources:applied,nestedCastResults,spellGeneratedResources,status:'observation-boundary',knownPrefix:true,
  reasons:[...(result.reasons||[]),reason]});
 const physicalGem=!spell?.castOrigin&&spell?.tags?.ZONE==='HAND'&&castIndex===0
  &&require('../data/blood-gem-family').definitionBound(cardFor(spell?.cardId));
 const possible=(before.trinkets||[]).filter(e=>RULES[e.cardId]&&(e.cardId!=='BG36_MagicItem_409'||physicalGem)
  &&forestQuality.countsCast(e.cardId,spell,castIndex)
  &&(!['targeted','targeted-gold-countdown'].includes(RULES[e.cardId])||targetId!=null));
 if(!possible.length)return result;
 if(kind==='unknown')return boundary('trinket-spell-source-unobserved');
 const equipped=possible.filter(e=>(phase==null||callbackPhase(RULES[e.cardId])===phase)&&applicable(RULES[e.cardId],kind,targetId,spell,cardFor,before.board,before.shop));
 if(!equipped.length)return result;
 if(equipped.some(e=>['targeted','all'].includes(RULES[e.cardId]))
  &&!['stats','stats-and-keyword','stats-and-toggle-keyword','stats-all-friendly','stats-four-friendly',
   'stats-leftmost-friendly','tribal-current-stats','tribe-current-minions-stats','set-armor','gain-gold','cast-callbacks-only','stats-deity','tavern-half-stats','double-friendly-health-and-taunt'].includes(effect?.kind)
  &&!(kind==='tavern'&&effect?.kind==='stat-assignment'&&effect.statAssignmentSource))
  return boundary('trinket-spell-nonadditive-primary-order-unobserved');
 const sources=equipped.map(e=>inspect(e,owner,cardFor));
 if(sources.some(s=>!s))return boundary('trinket-spell-current-parameters-unobserved');
 sources.sort((a,b)=>Number(callbackPhase(a.rule)==='afterTavernSpellCast')-Number(callbackPhase(b.rule)==='afterTavernSpellCast'));
 for(const initial of sources){
  const source=inspect(state.trinkets.find(e=>id(e)===initial.entityId),owner,cardFor);
  if(!source)return boundary('trinket-spell-current-parameters-unobserved');
  if(source.rule==='spell-replacement-countdown'){
   const triggered=source.remainingBefore===1,remainingAfter=triggered?null:source.remainingBefore-1;
   state={...state,trinkets:state.trinkets.map(e=>id(e)!==source.entityId?e:{...e,scriptDataNum1:remainingAfter,
    ...(e.cardText!=null?{cardText:source.text}:{}),tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:remainingAfter,
     ...(e.tags.CARDTEXT!=null?{CARDTEXT:source.text}:{})}})};
   applied.push({...source,remainingAfter,casts:1,triggered,...(source.cardId===rune.ID?{castInputs:[rune.input(spell)]}:{})});
   if(triggered)return boundary('trinket-spell-replacement-requires-observation');
   continue;
  }
  if(source.rule==='targeted-gold-countdown'){
   const goldGain=source.remainingBefore===1?1:0,remainingAfter=goldGain?source.threshold:source.remainingBefore-1;
   if(goldGain){
    const gain=require('./effect-transition').forecastTargetedSpell(state,{kind:'gain-gold',amount:goldGain},null);
    if(gain.status!=='deterministic')return boundary(gain.reasons[0]);
    state=gain.nextState;
    events.push(...gain.events.map(e=>({...e,sourceEntityId:source.entityId,sourceCardId:source.cardId,trigger:'targeted-spell-countdown'})));
   }
   state={...state,trinkets:state.trinkets.map(e=>id(e)!==source.entityId?e:{...e,scriptDataNum1:remainingAfter,
    ...(e.cardText!=null?{cardText:source.text}:{}),tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:remainingAfter,
     ...(e.tags.CARDTEXT!=null?{CARDTEXT:source.text}:{})}})};
   applied.push({...source,remainingAfter,casts:1,goldGain});continue;
  }
  if(source.rule==='quality-countdown'){
   const r=forestQuality.project(state,source,{spell,castIndex});
   state=r.nextState;if(r.source)applied.push(r.source);
   if(r.status!=='modeled')return boundary(r.reason);
   continue;
  }
  if(source.rule==='spell-resource-countdown'){
   const r=_reqTrinketSpecialists().trinketSpellResource.project(state,source,{castInputEntityId});
   if(r.status!=='modeled')return boundary(r.reason);
   state=r.nextState;applied.push(r.source);if(r.resource)spellGeneratedResources.push(r.resource);
   continue;
  }
  if(['generated-spellcraft','reflected-friendly-spell'].includes(source.rule)){
   const r=_reqGeneratedTavernCast().project(state,source,spell,cardFor,
    {cards:cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),magneticRandom:random,skipMagneticNative:skipNative,castInputEntityId,reflectedTargetId:targetId});
   if(r.status==='random-branch')return r;
   if(!r.nextState){applied.push(source);return boundary((r.reasons||[])[0]??'generated-tavern-cast-unmodeled');}
   state=r.nextState;events.push(...r.events);nestedCastResults.push(r);applied.push(source);
   if(r.status!=='deterministic')return boundary((r.reasons||[])[0]??'generated-tavern-cast-unmodeled');
   continue;
  }
  if(source.rule==='gem-countdown'){
   const r=_reqTrinketGemCountdown().project(state,source,{cards:cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),random,skipNative});
   if(r.status==='random-branch')return r;
   if(r.status!=='modeled'){
    // A mandatory repeat may already have advanced this source. That
    // intermediate count is not the final receipt of an unresolved gem
    // suffix. Retain the known spell prefix and leave only this count unknown.
    state=require('./state-semantics').makeSearchState(state);
    state.trinkets=state.trinkets.map(e=>id(e)!==source.entityId?e:{...e,scriptDataNum1:null,
     tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:null}});
    applied.push({...source,remainingAfter:null,casts:1,counterOutcome:'unresolved-suffix'});
    return boundary(r.reason);
   }
   state=r.nextState;events.push(...r.events);applied.push(r.source);if(r.bloodGemStats)gemStrength=r.bloodGemStats;
   continue;
  }
  const {board,hand,shop,deity}=state;
  let recipients=[],handRecipients=[],shopRecipients=[];
  if(source.rule==='targeted'){
   const target=board.find(e=>id(e)===targetId),shopTarget=(shop||[]).find(e=>id(e)===targetId);
   if(target)recipients=[target];
   else if(shopTarget&&Number.isSafeInteger(before.botPlayerId)&&before.botPlayerId!==owner
    &&shopTarget.tags?.CONTROLLER===before.botPlayerId)shopRecipients=[shopTarget];
   else return boundary('trinket-spell-target-not-observed-on-board-or-tavern');
  }else if(source.rule==='all')recipients=board;
  else if(source.rule==='all-shop')shopRecipients=(shop||[]).filter(e=>e.tags?.CARDTYPE==='MINION');
  else if(source.rule==='deity'){
   if(!require('./deity-state').deityReady(deity)||deity.playerId!==owner
    ||!require('./deity-spell-source').materializedSupported({...before,board,hand,deity},cardFor)
    ||![deity.attack+source.attack,deity.health+source.health].every(integer))
    return boundary('trinket-spell-deity-state-unobserved');
   recipients=board.filter(e=>e.tags?.BACON_OLD_GOD===1||cardFor(e.cardId)?.mechanics?.includes('BACON_OLD_GOD'));
  }
  else if(source.rule==='leftmost'){
   const ordered=rows=>rows.slice().sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION),
    boardRows=ordered(board),handRows=ordered((hand||[]).filter(e=>e.tags?.CARDTYPE==='MINION'));
   if([...boardRows,...handRows].some(e=>!integer(e.tags?.ZONE_POSITION)||e.tags.ZONE_POSITION<1)
    ||new Set(boardRows.map(e=>e.tags.ZONE_POSITION)).size!==boardRows.length
    ||new Set(handRows.map(e=>e.tags.ZONE_POSITION)).size!==handRows.length)
    return boundary('trinket-spell-leftmost-order-unobserved');
   recipients=boardRows.slice(0,1);handRecipients=handRows.slice(0,1);
   if(boardRows.length&&boardRows.every((e,i)=>e.tags.ZONE_POSITION===i+1))
    boardOrder=boardRows.map(e=>({entityId:id(e),cardId:e.cardId,controller:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION}));
  }
  else if(!['spellcraft-shields','undead-global','scouts'].includes(source.rule)){
   const matches=board.map(e=>({e,races:require('../data/current-effective-races').read(e,before,cardFor)?.races}));
   if(matches.some(r=>!r.races))return boundary('trinket-spell-current-races-unobserved');
   recipients=matches.filter(r=>source.rule==='pirates'?r.races.includes('PIRATE')||r.races.includes('ALL')
    :r.races.length===0).map(r=>r.e);
  }
  if([...recipients,...handRecipients].some(e=>e.tags?.CONTROLLER!==owner||!['PLAY','HAND'].includes(e.tags.ZONE)||e.tags.CARDTYPE!=='MINION'
   ||![e.tags.ATK,e.tags.HEALTH,e.tags.ATK+source.attack,e.tags.HEALTH+source.health].every(integer)))
   return boundary('trinket-spell-current-recipient-unobserved');
  if(shopRecipients.some(e=>e.tags?.CONTROLLER!==before.botPlayerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION'
   ||![e.tags.ATK,e.tags.HEALTH,e.tags.ATK+source.attack,e.tags.HEALTH+source.health].every(integer)))
   return boundary('trinket-spell-current-tavern-recipient-unobserved');
  const draft=require('./state-semantics').makeSearchState(state),operations=[...recipients.map(e=>({targetId:id(e),targetZone:'BOARD',attack:source.attack,health:source.health})),
   ...shopRecipients.map(e=>({targetId:id(e),targetZone:'SHOP',attack:source.attack,health:source.health}))],
   actor=draft.trinkets.find(e=>id(e)===source.entityId);let native=null;
  if(source.rule==='undead-global'&&_reqUndeadPlayerBonus().ready(draft.undeadPlayerBonus)){
   draft.globalInfo={...draft.globalInfo,UndeadAttackBonus:draft.undeadPlayerBonus.attack};
   draft.globalInfoKnownFields=[...new Set([...draft.globalInfoKnownFields||[],'UndeadAttackBonus'])];
  }
  const nativePirates=source.rule==='pirates'&&source.attack===4&&source.health===4;
  if(nativePirates&&recipients.some(e=>setSailTotals(e)===null))return boundary('miniature-ship-retained-stats-unobserved');
  if(source.rule==='deity'||['spellcraft-shields','undead-global','scouts'].includes(source.rule)||operations.length){
   native=require('./sdk-end-turn').project(draft,actor,{cards:cards??_reqAutomaticGemBattlecry().forCardFunction(cardFor),projectedOrder:true,random,
    ...(source.rule==='deity'?{primaryDeity:{attack:source.attack,health:source.health}}:nativePirates||['spellcraft-shields','undead-global','scouts'].includes(source.rule)
     ?{primaryTavernSpell:{mode:source.rule==='scouts'?'trinket-on-spell':'trinket-after-spell',spellCardId:spell.cardId,pair:[source.attack,source.health],
       ...(source.rule==='undead-global'?{undeadAmount:source.attack}:{})}}:{primaryStatSequence:operations})});
   if(native.status!=='modeled')return boundary(native.reason||'trinket-spell-native-primary-unobserved');
  }
  if(source.rule==='leftmost')handRecipients=(draft.hand||[]).filter(e=>e.tags.CARDTYPE==='MINION')
   .sort((a,b)=>a.tags.ZONE_POSITION-b.tags.ZONE_POSITION).slice(0,1);
  applyDirectHandStats(draft,handRecipients.map(id),source);
  if(source.rule==='all-shop')draft.shopRaceBuffs=require('./shop-race-buff-ledger').plannedAllShop(
   draft.shopRaceBuffs,draft,source.entityId,source,source.cardId);
  events.push(...(native?.events||[]).filter(e=>e.kind!=='permanent-deity-stats'&&(e.attack||e.health)).map(e=>({...e,
   kind:e.lifetime==='until-next-turn'?'temporary-stats':e.zone==='shop'?'permanent-shop-stats':'permanent-stats',
   sourceCardId:e.sourceCardId??source.cardId,trigger:'trinket-spell-cast'})));
  events.push(...handRecipients.map(e=>({kind:'permanent-stats',zone:'hand',targetId:id(e),targetCardId:e.cardId,
   attack:source.attack,health:source.health,sourceEntityId:source.entityId,sourceCardId:source.cardId,trigger:'trinket-spell-cast'})));
  if(source.rule==='deity')events.push({kind:'permanent-deity-stats',targetId:'player:'+deity.playerEntityId+':deity',playerEntityId:deity.playerEntityId,
   attack:draft.deity.attack-deity.attack,health:draft.deity.health-deity.health,sourceEntityId:source.entityId,sourceCardId:source.cardId,trigger:'trinket-spell-cast'});
  state=draft;applied.push(source);
  if(source.rule==='pirates'&&!nativePirates)return boundary('miniature-ship-current-retained-parameters-require-observation');
 }
 return {...result,nextState:state,events,trinketCastSources:applied,nestedCastResults,spellGeneratedResources,...(gemStrength?{bloodGemStats:gemStrength}:{}),
  ...(applied.some(s=>s.rule==='undead-global')&&_reqUndeadPlayerBonus().ready(before.undeadPlayerBonus)&&_reqUndeadPlayerBonus().ready(state.undeadPlayerBonus)
   ?{undeadPlayerBonus:{before:structuredClone(before.undeadPlayerBonus),after:structuredClone(state.undeadPlayerBonus)}}:{}),
  ...(state.flags?.nativeThresholdObservationRequired?{status:'observation-boundary',knownPrefix:true,reasons:['threshold-shield-one-shot-state-unobserved']}:{}),...(boardOrder?{boardOrder}:{})};
}
function verifySource(source,before,after,playerId,proof={}){
 if(source?.family==='trinket-spell-replacement'){
  const remaining=source.remainingBefore,casts=source.casts,physicalOnly=source.cardId==='BG36_MagicItem_409',threshold=physicalOnly?10:rune.CASTS,
    metadata=require('../data/current-trinket-script-metadata'),
    observed=pack=>pack?.trinkets?.find(e=>id(e)===source.entityId&&e.cardId===source.cardId);
  if(![rune.ID,'BG36_MagicItem_409'].includes(source.cardId)||source.rule!==RULES[source.cardId]||source.owner!==playerId
   ||source.threshold!==threshold||physicalOnly&&source.physicalOnly!==true||plain(source.text)!==plain(facts[source.cardId].printed.templateText)
   ||!integer(remaining)||remaining<1||remaining>threshold||!integer(casts)||casts<1||casts>remaining)return false;
  if(source.triggered){
   const raw=observed(proof.before);
   return casts===remaining&&source.remainingAfter===null&&raw?.tags?.CONTROLLER===playerId
    &&raw.tags.ZONE==='PLAY'&&raw.tags.CARDTYPE==='BATTLEGROUND_TRINKET'
    &&slots.read(raw,1).value===remaining&&(!physicalOnly||slots.read(raw,2).value===threshold&&metadata.inspect(raw))
    &&(physicalOnly?!!_reqDataCurrentVisibleState().observedTrinketReplacement(source,proof.before,proof.after):rune.verify(source,proof));
  }
  return source.triggered===false&&source.remainingAfter===remaining-casts&&source.remainingAfter>0
   &&[before,after].every((row,i)=>{
    const raw=observed(i?proof.after:proof.before),count=i?source.remainingAfter:remaining;
    return row?.id===source.entityId&&row.cardId===source.cardId&&row.controller===playerId
     &&row.zone==='PLAY'&&row.cardType==='BATTLEGROUND_TRINKET'
     &&(raw?metadata.inspect(raw):slots.unusedCaptured(row,physicalOnly?3:2))
     &&(physicalOnly||!raw||raw.tags.TAG_SCRIPT_DATA_NUM_2==null||slots.read(raw,2).value===0)
     &&(!physicalOnly||slots.captured(row,2)===threshold)&&slots.captured(row,1)===count
     &&(row.cardText==null||[plain(source.text),plain(String(source.text).replaceAll('{0}',String(count))
      .replaceAll('{1}',String(threshold)))].includes(plain(row.cardText)));
   })&&(physicalOnly||rune.verify(source,proof));
 }
 if(source?.family==='trinket-targeted-gold'){
  const casts=source.casts,remaining=source.remainingBefore,hasThreshold=facts[source.cardId]?.printed.scriptSlots[1]!=null,
   threshold=hasThreshold?slots.captured(before,2):facts[source.cardId]?.printed.scriptSlots[0];
  return source.cardId==='BG36_MagicItem_307'&&source.rule===RULES[source.cardId]&&source.owner===playerId
   &&integer(threshold)&&threshold>0&&source.threshold===threshold
   &&integer(casts)&&casts>0&&integer(remaining)&&remaining>=1&&remaining<=threshold
   &&source.remainingAfter===((remaining-1-casts)%threshold+threshold)%threshold+1&&source.goldGain===Math.floor((threshold-remaining+casts)/threshold)
   &&[before,after].every((row,i)=>row?.id===source.entityId&&row.cardId===source.cardId&&row.controller===playerId
    &&row.zone==='PLAY'&&row.cardType==='BATTLEGROUND_TRINKET'&&slots.unusedCaptured(row,hasThreshold?3:2)
    &&(!hasThreshold||slots.captured(row,2)===threshold)
    &&slots.captured(row,1)===(i?source.remainingAfter:remaining)
    &&(row.cardText==null||[plain(source.text),plain(String(source.text).replaceAll('{0}',String(i?source.remainingAfter:remaining))
     .replaceAll('{1}',String(threshold)))].includes(plain(row.cardText))));
 }
 if(source?.family==='trinket-spell-quality')return forestQuality.verify(source,before,after,playerId);
 if(source?.family==='trinket-gem-countdown')return _reqTrinketGemCountdown().verify(source,before,after,playerId);
 return source?.family==='trinket-spell-growth'&&RULES[source.cardId]===source.rule&&source.owner===playerId
  &&[before,after].every(row=>row?.id===source.entityId&&row.cardId===source.cardId
   &&row.controller===playerId&&row.zone==='PLAY'&&row.cardType==='BATTLEGROUND_TRINKET'
   &&(source.rule==='typeless'?source.attack===4&&source.health===4:source.rule==='undead-global'?source.attack===(source.cardId==='BG30_MagicItem_547t'?2:1)&&source.health===0
    :slots.captured(row,1)===source.attack&&slots.captured(row,2)===source.health)
   &&(row.cardText==null||[plain(source.text),plain(String(source.text)
    .replaceAll('{0}',String(source.attack)).replaceAll('{1}',String(source.health)))].includes(plain(row.cardText))));
}
function selectionValue(cardId,ctx,choice,cardFor){
 if(!RULES[cardId]||RULES[cardId]==='all-shop')return undefined;
 const card=cardFor(cardId),f=facts[cardId],brain=ctx.brain;
 if(choice?.cardId&&choice.cardId!==cardId||!f||card?.id!==cardId||card.dbfId!==f.identity.dbfId||card.type!=='Battleground_trinket'
  ||card.set!=='Battlegrounds'||plain(card.text)!==plain(f.printed.templateText??f.printed.text)
  ||f.printed.scriptSlots.some((n,i)=>(card.scriptNums?.[i]??null)!==n))return null;
 const contextBound=!!require('./spell-runtime-context').stamp(ctx);
 const profile=(boardValue=0,handValue=0)=>({requiredCapabilities:[],immediate:{tempo:boardValue,economy:handValue},source:'current-trinket-spell-growth:'+cardId,
  reason:'按已持有法术的同目标施放比较饰品带来的条件增量',
  unknown:['selection-and-spell-cast-not-yet-observed','other-future-spells-and-survival-unobserved',
   ...(!contextBound?['retained-hand-gain-requires-current-recruit-context']:[])],
  spellCastOpportunity:{value:boardValue+handValue,boardValue,handValue,
   scope:'one-held-spell-conditional-comparison',actualGainConfirmed:false}});
 if((ctx.trinkets||[]).some(e=>e.cardId===cardId))return profile(0);
 if(!brain||!integer(ctx.playerId)||ctx.playerId<=0||!Array.isArray(ctx.board)||!Array.isArray(ctx.hand))return profile(0);
 const existing=new Set([...ctx.board,...ctx.hand,...(ctx.shop||[]),...(ctx.trinkets||[])].map(id));
 let entityId=choice?.entityId??choice?.id;
 if(!integer(entityId)||entityId<=0||existing.has(entityId)){entityId=2000000000;while(existing.has(entityId))entityId--;}
 const amounts=[1,2].map(n=>{
  const key='TAG_SCRIPT_DATA_NUM_'+n,field='scriptDataNum'+n;
  return Object.hasOwn(choice?.tags||{},key)?choice.tags[key]:Object.hasOwn(choice||{},field)?choice[field]:card.scriptNums?.[n-1];
 });
 if(!['typeless','undead-global'].includes(RULES[cardId])&&!amounts.every(integer))return profile(0);
 const projected={id:entityId,cardId,projectionOnly:true,tags:{CONTROLLER:ctx.playerId,ZONE:'PLAY',CARDTYPE:'BATTLEGROUND_TRINKET',
  ...(choice?.tags?.CARDTEXT!=null?{CARDTEXT:choice.tags.CARDTEXT}:{}),
  ...(['typeless','undead-global'].includes(RULES[cardId])?{}:{TAG_SCRIPT_DATA_NUM_1:amounts[0],TAG_SCRIPT_DATA_NUM_2:amounts[1]})}},
  offered={...ctx,trinkets:[...(ctx.trinkets||[]),projected]},
  forecast=require('./effect-transition').forecastSpellWithBoardTriggers,
  evaluate=require('./board-value').evaluateBoardValue;
 if(!inspect(projected,ctx.playerId,cardFor))return profile(0);
 let best=0,bestBoard=0,bestHand=0;
 for(const spell of ctx.hand){
  if(spell.tags?.CONTROLLER!==ctx.playerId||spell.tags.ZONE!=='HAND'||!['SPELL','BATTLEGROUND_SPELL'].includes(spell.tags.CARDTYPE))continue;
  const p=require('./guide-spell-growth').currentGuideProfile(spell,ctx,brain),effect=p?.effect;
  if(p?.executionReady===false||!effect||!['stats','stats-and-keyword','stats-all-friendly','stats-four-friendly','stats-leftmost-friendly'].includes(effect.kind))continue;
  const targets=['friendly-minion','friendly-elemental'].includes(p.targetType)?ctx.board.map(id):p.targetType==='live-board-or-tavern-minion'?
   [...ctx.board,...ctx.shop||[]].filter(e=>e.tags.CARDTYPE==='MINION').map(id):
   ['friendly-board','none'].includes(p.targetType)?[null]:[];
  for(const target of targets){
   const picked=require('./targets').chooseTarget({cardId:spell.cardId,sourceEntity:spell,targets:target==null?[]:[target],ctx,brain});
   if(!picked.supported||target!=null&&picked.target!==target)continue;
   const before=forecast(ctx,effect,target,cardFor,spell,{cards:brain.cards}),
    after=forecast(offered,effect,target,cardFor,spell,{cards:brain.cards});
   if(before.status!=='deterministic'||after.status!=='deterministic'||!before.nextState||!after.nextState
    ||(before.castCount??1)!==(after.castCount??1))continue;
   // Use the same transition and retained-hand owner as recruit planning.
   // The forecast is conditional: it consumes no live card and does not
   // turn the held minion into a combat body. Board value already prices
   // any applicable hand-combat contribution; retainedHandValue removes it.
   const score=(r,c)=>{
    const draft={...c,flags:{...c.flags},transitionEvents:[...(c.transitionEvents||[])]};
    if(!require('./spell-forecast-state').applySpellForecast(draft,r,{sourceEntityId:id(spell)}))return null;
    const deployment=require('./deployment-opportunity');
    deployment.carryRetainedHandGrowth(c,draft,{cards:brain.cards});
    const state={...c,...draft,projectEndTurn:false,ownedHandBaseline:ctx.hand,
     retainedHandGrowth:draft.flags?.retainedHandGrowth};
    const board=evaluate(draft.board,state),hand=deployment.retainedHandValue(draft.board,state,board).total;
    return {board:board.total,hand,total:board.total+hand};
   };
   const without=score(before,ctx),withTrinket=score(after,offered),
    incremental=withTrinket&&without?withTrinket.total-without.total:null;
   if(Number.isFinite(incremental)&&incremental>best){
    best=incremental;bestBoard=withTrinket.board-without.board;bestHand=withTrinket.hand-without.hand;
   }
  }
 }
 return profile(bestBoard,bestHand);
}
module.exports={RULES,inspect,apply,verifySource,selectionValue,applyDirectHandStats,setSailExpectation,verifySetSail};
