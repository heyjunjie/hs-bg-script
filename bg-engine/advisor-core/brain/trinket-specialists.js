'use strict';
const _reqBgChoice = () => require('../bg-choice');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqScoutChoiceChain = () => require('./scout-choice-chain');

const catalog=require('../data/card-catalog.json').records,
 current=require('../data/current-visible-state'),
 slots=require('../data/current-script-slots'),
 runtime=require('./spell-runtime-context');

const integer=n=>Number.isSafeInteger(n)&&n>=0,
 idOf=e=>e?.id??e?.entityId,
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');

// ── Section 1: azeroth-globe ────────────────────────────────────────────────
const GLOBE_ID='BG30_MagicItem_425',GLOBE_FACTS=catalog[GLOBE_ID],
 globeCadence=GLOBE_FACTS.printed.scriptSlots[0];

function globeDefinition(card){
 return card?.id===GLOBE_ID&&card.dbfId===GLOBE_FACTS.identity.dbfId&&card.type==='Battleground_trinket'
  &&card.set==='Battlegrounds'&&card.spellSchool==='LESSER_TRINKET'&&card.text===GLOBE_FACTS.printed.templateText;
}

function globeCountdown(source,owner,card){
 if(source?.cardId!==GLOBE_ID||!globeDefinition(card)||source.tags.CONTROLLER!==owner||source.tags.BACON_TRINKET!==1
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 const remaining=slots.read(source,1).value;
 return integer(remaining)&&remaining<=globeCadence?remaining:null;
}

function globeSelection(state,history,outcome,cardFor){
 return history?.source===GLOBE_ID?require('./opening-trinket-discovery').selection(state,history,outcome,cardFor):null;
}

function globeClosedDiscovery(state,block,cardFor){
 return block.cardId===GLOBE_ID?require('./opening-trinket-discovery').closedDiscovery(state,block,cardFor):null;
}

const azerothGlobe={ID:GLOBE_ID,cadence:globeCadence,definition:globeDefinition,
 countdown:globeCountdown,selection:globeSelection,closedDiscovery:globeClosedDiscovery};

// ── Section 2: discard-gem-trinket ──────────────────────────────────────────
const DGT_ID='BG30_MagicItem_402',DGT_DBF=111476,DGT_FIXED=catalog[DGT_ID];

function dgtDefinition(card){
 return card?.id===DGT_ID&&card.dbfId===DGT_DBF&&card.type==='Battleground_trinket'
  &&card.set==='Battlegrounds'&&card.text===DGT_FIXED.printed.templateText;
}

function dgtInspect(ctx,source,cardFor){
 if(source?.cardId!==DGT_ID||!dgtDefinition(cardFor(DGT_ID))||source.tags?.CONTROLLER!==ctx.playerId
  ||source.tags.BACON_TRINKET!==1||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ||source.tags.CARDTEXT!=null&&source.tags.CARDTEXT!==DGT_FIXED.printed.templateText)return null;
 return {family:'sdk-driver-portrait-discard',entityId:idOf(source),cardId:DGT_ID,dbfId:DGT_DBF,owner:ctx.playerId,
  ruleText:DGT_FIXED.printed.templateText};
}

function dgtPresent(ctx){return (ctx.trinkets||[]).some(e=>e.cardId===DGT_ID);}

function dgtTypedInput(before,candidate){
 const a=candidate.action||{},kinds=['generate-tavern-spell','generate-aberration','grow-tavern-spells','discard-for-blood-gems','discard-for-deity'];
 return candidate.handEntity===a.target&&candidate.handEntity!=null
  &&(a.kind==='activate'||a.kind==='heroPower'&&a.cardId===require('./aberration-payout').HERO)&&kinds.includes(a.activation?.kind)
  ||candidate.simulationOnly===true&&['endTurnDiscard','linkedDiscard','timewarpedKthirDiscard'].includes(a.kind)
  ||a.kind==='play'&&!!require('./wandering-spell-link').link(before,before.hand.find(e=>idOf(e)===a.entityId));
}

function dgtApply(before,draft,candidate,discarded,{cards,random=null}={}){
 const empty={events:[],sources:[],reasons:[],expected:null};if(!discarded||!dgtPresent(before))return empty;
 const get=cid=>cards.getCard(cid,false),rows=(before.trinkets||[]).filter(e=>e.cardId===DGT_ID),
  sources=rows.map(e=>dgtInspect(before,e,get)),reasons=[],strength=draft.bloodGemStats,
  pair=strength&&[strength.attack,strength.health].every(integer)?{attack:strength.attack,health:strength.health}:null,
  recipients=draft.board.filter(e=>e.tags?.CARDTYPE==='MINION'&&e.tags.CONTROLLER===before.playerId&&e.tags.ZONE==='PLAY')
   .map(e=>({entityId:idOf(e),cardId:e.cardId,zone:'PLAY'})),
  expected={schema:'discard-gem-trinket/v1',context:runtime.stamp(before),owner:before.playerId,
   actorEntityId:candidate.action.entityId,actorCardId:candidate.action.cardId,
   discardedEntityId:idOf(discarded),discardedCardId:discarded.cardId,sources:sources.filter(Boolean),recipients,
   bloodGemStats:pair,boardOrder:recipients.map(e=>e.entityId),status:'known',actualGainConfirmed:false};
 if(sources.some(s=>!s))reasons.push('discard-gem-current-source-unobserved');
 if(!pair)reasons.push('discard-gem-current-strength-unobserved');
 if(draft.board.some(e=>e.tags?.CARDTYPE==='MINION'&&(![e.tags.ATK,e.tags.HEALTH].every(integer)
   ||e.tags.CONTROLLER!==before.playerId||e.tags.ZONE!=='PLAY')))reasons.push('discard-gem-current-board-unobserved');
 if(reasons.length)return {...empty,reasons,expected:{...expected,status:'observation-boundary',reasons}};
 const events=[];
 for(const source of sources){
  const next=require('./state-semantics').makeSearchState(draft),entity=next.trinkets.find(e=>idOf(e)===source.entityId&&e.cardId===DGT_ID),
   result=_reqSdkEndTurn().project(next,entity,{cards,projectedOrder:true,random,
    primaryDiscard:{discarded:{entityId:idOf(discarded),cardId:discarded.cardId}}});
  if(result.status==='random-branch')return result;
  if(result.status!=='modeled'){reasons.push(result.reason??'discard-gem-native-callback-unobserved');continue;}
  for(const key of ['board','hand','shop','trinkets','deity','globalInfo','globalInfoKnown','globalInfoKnownFields','bloodGemStats','undeadPlayerBonus','questEntities','questRewardEntities','flags'])
   if(Object.hasOwn(next,key))draft[key]=next[key];
  events.push(...result.events.map(e=>({...e,kind:e.kind??'permanent-stats',sourceEntityId:e.sourceEntityId??source.entityId,
   sourceCardId:e.sourceCardId??DGT_ID,trigger:'discard-gem-trinket'})));
  reasons.push(...result.unpriced||[]);
 }
 return {events,sources:sources.filter(Boolean),reasons,
  expected:{...expected,status:reasons.length?'observation-boundary':'known',...(reasons.length?{reasons}:{})}};
}

const discardGemTrinket={ID:DGT_ID,definition:dgtDefinition,inspect:dgtInspect,present:dgtPresent,typedInput:dgtTypedInput,apply:dgtApply};

// ── Section 3: rune-of-transmutation ────────────────────────────────────────
const RUNE_ID=current.TRANSMUTATION_RUNE,RUNE_CASTS=catalog[RUNE_ID].printed.scriptSlots[0];

function runeCastFrames(frames,owner){
 return frames.filter(f=>f.owner===owner&&f.channel==='PowerTaskList'&&['PLAY','POWER'].includes(f.type)
  &&['SPELL','BATTLEGROUND_SPELL'].includes(catalog[f.cardId]?.printed.type))
  .map(f=>({frameId:f.frameId,entityId:f.entityId,cardId:f.cardId}));
}

function runeObserveCounter(entity,from,to,frames,line){
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>RUNE_CASTS||to<0||to>=from)return;
 const spells=runeCastFrames(frames,entity.tags.CONTROLLER);
 if(spells.length)entity.transmutationRuneCasts=[...(entity.transmutationRuneCasts||[]),{line,from,to,spells}].slice(-RUNE_CASTS);
}

function runeInput(spell){
 return {cardId:spell.cardId,entityId:!spell.castOrigin&&!spell.projectionOnly&&spell.tags?.ZONE==='HAND'?idOf(spell)??null:null};
}

function runeMatchesCast(frames,input){
 return !!frames?.some(f=>f.cardId===input.cardId&&(input.entityId==null||f.entityId===input.entityId));
}

function runeObservedCasts(source,proof,row,through){
 let remaining=source.remainingBefore,count=0;
 for(const step of row?.transmutationRuneCasts||[]){
  if(step.line<=proof.before.watermark||step.line>through)continue;
  const debit=step.from-step.to,inputs=source.castInputs.slice(count,count+debit);
  if(step.from!==remaining||inputs.length!==debit||!inputs.every(s=>runeMatchesCast(step.spells,s)))return null;
  remaining=step.to;count+=debit;
 }
 return count;
}

function runeVerify(source,proof){
 if(!proof.before||!proof.after||source.castInputs?.length!==source.casts)return false;
 const old=proof.after.trinkets.find(e=>idOf(e)===source.entityId);
 if(!source.triggered)return runeObservedCasts(source,proof,old,proof.after.watermark)===source.casts;
 const replacement=current.observedTrinketReplacement(source,proof.before,proof.after);
 if(!current.greaterNagaTrinket(replacement?.cardId))return false;
 const last=source.castInputs.at(-1),same=idOf(replacement)===source.entityId,
  settlement=same?replacement.trinketReplacementChanges.find(c=>
   c.sourceEntityId===source.entityId&&c.owner===source.owner&&c.from===RUNE_ID&&c.to===replacement.cardId
   &&c.line>proof.before.watermark&&c.line<=proof.after.watermark&&runeMatchesCast(c.runeSpellFrames,last)):
   replacement.zoneTransitions?.find(z=>z.channel==='PowerTaskList'&&z.to==='PLAY'&&z.cardId===replacement.cardId
    &&z.line>proof.before.watermark&&z.line<=proof.after.watermark&&z.causes?.some(f=>f.entityId===source.entityId
     &&f.cardId===RUNE_ID&&f.owner===source.owner)&&runeMatchesCast(runeCastFrames(z.causes,source.owner),last));
 if(!settlement)return false;
 const count=runeObservedCasts(source,proof,old,settlement.line);
 return count===source.casts||count===source.casts-1;
}

const runeOfTransmutation={ID:RUNE_ID,CASTS:RUNE_CASTS,castFrames:runeCastFrames,
 observeCounter:runeObserveCounter,input:runeInput,verify:runeVerify};

// ── Section 4: wisdom-supply ────────────────────────────────────────────────
const WS_SOURCE='BG31_MagicItem_903',WS_SPELL='BG30_802',WS_CHARGES=2,
 wsSpellTypes=['SPELL','BATTLEGROUND_SPELL'];

function wsSpellDefinition(cardFor){
 const card=cardFor(WS_SPELL),fact=catalog[WS_SPELL];
 return card?.id===WS_SPELL&&card.dbfId===fact.identity.dbfId&&card.set==='Battlegrounds'
  &&card.type==='Battleground_spell'&&card.spellSchool==='TAVERN'&&card.text===fact.printed.templateText
  &&card.tags?.QUEST_PROGRESS_TOTAL===WS_CHARGES&&card.tags?.TAG_SCRIPT_DATA_NUM_1===WS_CHARGES?card:null;
}

function wsSupplyRule(cardFor){
 const card=cardFor(WS_SOURCE),fact=catalog[WS_SOURCE],spell=wsSpellDefinition(cardFor);
 return spell&&card?.id===WS_SOURCE&&card.dbfId===fact.identity.dbfId&&card.set==='Battlegrounds'
  &&card.type==='Battleground_trinket'&&card.spellSchool==='GREATER_TRINKET'&&card.text===fact.printed.templateText
  &&card.tags?.BACON_EVOLUTION_CARD_ID===spell.dbfId
  ?{dbfId:card.dbfId,count:1,fixedTavernSpell:{cardId:spell.id,dbfId:spell.dbfId}}:null;
}

function wsSupplyTiming(source,block,turn,step){
 if(source.tags.BACON_TRINKET!==1||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 if(block.effectIndex===0&&block.triggerKeyword==='TAG_NOT_SET')return 'acquisition';
 return block.effectIndex===2&&block.triggerKeyword==='TRIGGER_VISUAL'&&turn%2===1
  &&['MAIN_READY','MAIN_START_TRIGGERS'].includes(step)?'turn-start':null;
}

function wsObserve(state,owner){
 const active=[];
 for(const spell of state.entities.values()){
  if(spell.cardId!==WS_SPELL||spell.tags.CONTROLLER!==owner||spell.tags.OBJECTIVE!==1
   ||!current.visible(spell,{types:wsSpellTypes,zones:['SECRET'],allowRevealedObjective:true}))continue;
  const remaining=slots.read(spell,1).value;
  if(remaining>0&&remaining<=WS_CHARGES)active.push({entityId:spell.id,cardId:WS_SPELL,remaining});
 }
 return active;
}

function wsClosedSpell(state,block,cardFor){
 if(block.cardId!==WS_SPELL||!block.completed||block.lost||block.channel!=='PowerTaskList'
  ||block.owner!==state.humanPlayer()?.playerId||!wsSpellDefinition(cardFor))return null;
 const spell=state.entities.get(block.entityId),tags=spell?.tags,end=block.completedAtSource.line,
  remaining=slots.read(spell,1).value;
 if(spell?.cardId!==WS_SPELL||!wsSpellTypes.includes(tags.CARDTYPE)||tags.CONTROLLER!==block.owner||tags.OBJECTIVE!==1
  ||tags.QUEST_PROGRESS_TOTAL!==WS_CHARGES||!['OBJECTIVE','QUEST_PROGRESS_TOTAL'].every(key=>current.currentTag(spell,key))
  ||!Number.isSafeInteger(remaining)||remaining>WS_CHARGES)return null;
 const moved=(from,to)=>spell.zoneTransitions?.some(z=>z.cardId===WS_SPELL&&z.from===from&&z.to===to
  &&z.channel==='PowerTaskList'&&z.line>block.line&&z.line<=end&&z.causes?.some(f=>f.frameId===block.frameId));
 const updated=key=>{
  const source=spell.tagSources?.[key];
  return source?.channel==='PowerTaskList'&&source.line>block.line&&source.line<=end&&current.currentTag(spell,key);
 };
 const common={type:'helpfulRefreshObservation',schema:'helpful-refresh-observation/v1',gameId:state.gameId,turn:state.turn,
  owner:block.owner,spellEntityId:spell.id,spellCardId:WS_SPELL,frameId:block.frameId,endLine:end,remaining,trainingLabel:false};
 if(block.type==='PLAY'&&tags.ZONE==='SECRET'&&remaining===WS_CHARGES&&moved('HAND','SECRET')){
  const cost=spell.tagSources?.TAG_LAST_KNOWN_COST_IN_HAND;
  return {...common,status:'objective-installed',handCost:cost?.channel==='PowerTaskList'&&cost.line<block.line
   &&current.currentTag(spell,'TAG_LAST_KNOWN_COST_IN_HAND')?tags.TAG_LAST_KNOWN_COST_IN_HAND:null};
 }
 if(block.type!=='TRIGGER'||block.effectIndex!==2||block.triggerKeyword!=='TAG_NOT_SET'
  ||!updated('TAG_SCRIPT_DATA_NUM_1')||!updated('QUEST_PROGRESS')||tags.QUEST_PROGRESS!==WS_CHARGES-remaining)return null;
 if(remaining>0&&tags.ZONE==='SECRET')return {...common,status:'objective-progress-observed'};
 return remaining===0&&tags.ZONE==='GRAVEYARD'&&moved('SECRET','GRAVEYARD')?{...common,status:'objective-exhausted'}:null;
}

const wisdomSupply={SOURCE:WS_SOURCE,SPELL:WS_SPELL,supplyRule:wsSupplyRule,
 supplyTiming:wsSupplyTiming,observe:wsObserve,closedSpell:wsClosedSpell};

const { combatTimepiece } = require('../data/combat-timepiece');
// ── Section 6: trinket-spell-resource ───────────────────────────────────────
const TSR_ID='BG32_MagicItem_930',TSR_FACTS=catalog[TSR_ID];
const SECRETARY=new Set(['BG34_Giant_323','BG34_Giant_323_G']);
const rot=require('./season15/timewarp-rot');
const CENTURION=new Set(['BG34_PreMadeChamp_200','BG34_PreMadeChamp_200_G']),
 BOARD_CAST_RESOURCES=new Set([...SECRETARY,...CENTURION,...rot.ids]);
const castProgress=cardId=>require('../data/card-taxonomy-compiled.json').entries[cardId].progressBinding;

function boardCastResourceInspect(e,owner,cardFor){
 if(rot.ids.has(e.cardId))return rot.inspect(e,owner,cardFor);
 const copy=CENTURION.has(e.cardId),rule=copy&&castProgress(e.cardId);
 const {cardId}=e,f=catalog[cardId],c=cardFor(cardId),remaining=slots.read(e,1).value,threshold=slots.read(e,2).value,
  template=f.printed.templateText,rendered=template.replaceAll('{0}',String(remaining)).replaceAll('{1}',String(threshold)),
  texts=[template,...template.split('@'),rendered,...rendered.split('@')];
 if(c?.id!==cardId||c.dbfId!==f.identity.dbfId||c.type!=='Minion'||c.set!=='Battlegrounds'||c.text!==template
  ||f.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||!current.visible(e,{types:['MINION'],zones:['PLAY']})||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT
  ||copy&&(rule?.kind!=='turn_cap'||rule.currentSlot!==1||rule.thresholdSlot!==2||rule.payout.kind!=='copy-tavern-spell')
  ||threshold!==(copy?rule.threshold:2)||!integer(remaining)||remaining<(copy?0:1)||remaining>threshold
  ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&!texts.includes(t)))return null;
 return {family:'board-cast-resource',entityId:idOf(e),cardId,owner,remainingBefore:remaining,threshold,text:template};
}

function castResourcePayout(state,source,remainingAfter,requested,castInputEntityId,resource){
 const draft=require('./state-semantics').makeSearchState(state),field=source.family==='board-cast-resource'?'board':'trinkets';
 draft[field]=draft[field].map(e=>idOf(e)!==source.entityId?e:{...e,scriptDataNum1:remainingAfter,
  ...(e.cardText!=null?{cardText:source.text}:{}),tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:remainingAfter,
   ...(e.tags.CARDTEXT!=null?{CARDTEXT:source.text}:{})}});
 const occupied=state.hand.filter(e=>idOf(e)!==castInputEntityId).length,
  reserved=state.flags?.spellResourceReservedSlots??0,arrivals=requested?Math.min(requested,Math.max(0,state.handMax-occupied-reserved)):0;
 if(requested){
  draft.flags={...draft.flags,spellResourceReservedSlots:reserved+arrivals};
  if(arrivals&&resource.resourceType==='TAVERN_SPELL'&&resource.generatedCardId)draft.flags.projectedCastSpellCopies=[
   ...(state.flags?.projectedCastSpellCopies??[]),{generatedCardId:resource.generatedCardId,count:arrivals}];
  else if(arrivals&&resource.resourceType==='TAVERN_SPELL')draft.flags.projectedCastTavernSpells=(state.flags?.projectedCastTavernSpells??0)+arrivals;
  else if(arrivals&&resource.resourceType==='MINION'&&resource.generatedCardId)
   draft.flags.projectedCastMinions=(state.flags?.projectedCastMinions??0)+arrivals;
 }
 return {status:'modeled',nextState:draft,events:[],source:{...source,remainingAfter,casts:1,requested},
  ...(requested?{resource:{sourceEntityId:source.entityId,sourceCardId:source.cardId,owner:state.playerId,requested,arrivals,
   ...resource,identityKnown:!!resource.generatedCardId,actualGainConfirmed:false}}:{})};
}

function centurionRequests(source,spellCardId){
 const api=_reqSdkEndTurn().sdk(),actor={cardId:source.cardId,entityId:source.entityId,abiityChargesLeft:source.remainingBefore},
  requests=[],old=api.handInventory.addCardsInHand;
 try{
  api.handInventory.addCardsInHand=(_hero,_board,ids)=>requests.push(...ids);
  api.mappings[source.cardId].afterTavernSpellCast(actor,{hero:{},board:[],gameState:{},spellCardId});
 }finally{api.handInventory.addCardsInHand=old;}
 return requests.length===castProgress(source.cardId).payout.count&&requests.every(id=>id===spellCardId)
  ?{remainingAfter:actor.abiityChargesLeft,requested:requests.length}:null;
}
function projectBoardCastResource(state,entity,spell,cardFor,{castInputEntityId=null,targetId=null}={}){
 const copy=CENTURION.has(entity.cardId),spellCard=cardFor(spell?.cardId),school=spell?.tags?.SPELL_SCHOOL,
  unchanged={status:'deterministic',nextState:state,events:[]},boundary=reason=>({...unchanged,
   status:'observation-boundary',knownPrefix:true,reasons:[reason]});
 if(rot.ids.has(entity.cardId)){
  if(!rot.ownCast(state,spell,targetId,entity,cardFor))return unchanged;
  const source=rot.inspect(entity,state.playerId,cardFor);
  if(!source)return boundary('timewarped-rot-current-charge-unobserved');
  if(source.remainingBefore===0)return unchanged;
  if(!integer(state.handMax)||state.handMax<1)return boundary('board-cast-resource-current-capacity-unobserved');
  const {remainingAfter,requested}=rot.payout(state,source);
  const r=castResourcePayout(state,source,remainingAfter,requested,castInputEntityId,
   {resourceType:'MINION',generatedCardId:rot.OOZE});
  return {status:'deterministic',nextState:r.nextState,events:r.events,trinketCastSources:[r.source],
   spellGeneratedResources:[r.resource]};
 }
 if(copy?require('./spell-trigger-source').spellTriggerSource(spell,cardFor)!=='tavern'
  :spellCard?.type!=='Spell'||spellCard.spellSchool!=='SPELLCRAFT'||spell?.tags?.CARDTYPE!=='SPELL')return unchanged;
 const source=boardCastResourceInspect(entity,state.playerId,cardFor);
 if(!source||copy&&spellCard?.spellSchool!=='TAVERN'||!copy&&school!=null&&school!==10&&school!=='SPELLCRAFT')
  return boundary('board-cast-resource-current-source-unobserved');
 if(copy&&source.remainingBefore===0)return unchanged;
 const due=copy||source.remainingBefore===1;
 if(due&&(!integer(state.handMax)||state.handMax<1))return boundary('board-cast-resource-current-capacity-unobserved');
 const payout=copy?centurionRequests(source,spell.cardId)
  :{remainingAfter:due?source.threshold:source.remainingBefore-1,requested:due?(entity.cardId.endsWith('_G')?2:1):0};
 if(!payout)return boundary('board-cast-copy-current-quantity-unobserved');
 const r=castResourcePayout(state,source,payout.remainingAfter,payout.requested,castInputEntityId,{resourceType:'TAVERN_SPELL',
  ...(copy?{generatedCardId:spell.cardId}:{})});
 return {status:'deterministic',nextState:r.nextState,events:r.events,trinketCastSources:[r.source],
  ...(r.resource?{spellGeneratedResources:[r.resource]}:{})};
}

function tsrInspect(e,owner,cardFor){
 const c=cardFor(TSR_ID),remaining=slots.read(e,1).value,threshold=slots.read(e,2).value,
  template=TSR_FACTS.printed.templateText,rendered=template.replaceAll('{0}',String(remaining)).replaceAll('{1}',String(threshold));
 if(e?.cardId!==TSR_ID||c?.id!==TSR_ID||c.dbfId!==TSR_FACTS.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||c.text!==template||TSR_FACTS.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n)
  ||!current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT
  ||!integer(remaining)||remaining<1||remaining>8||threshold!==8||!slots.unused(e,3)
  ||[e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&t!==template&&t!==rendered))return null;
 return {family:'trinket-cast-resource',rule:'spell-resource-countdown',entityId:idOf(e),cardId:TSR_ID,owner,
  remainingBefore:remaining,threshold,text:template};
}

function tsrProject(state,source,{castInputEntityId=null}={}){
 const due=source.remainingBefore===1;
 if(due&&(!integer(state.tier)||state.tier<1||state.tier>7||!integer(state.handMax)||state.handMax<1))
  return {status:'observation-boundary',reason:'spell-resource-current-tier-or-hand-capacity-unobserved'};
 const api=_reqSdkEndTurn().sdk(),actor={cardId:TSR_ID,entityId:source.entityId,scriptDataNum1:source.remainingBefore},
  token={},requests=[],pools=[],old=api.handInventory.addCardsInHand;
 try{
  api.handInventory.addCardsInHand=(_hero,_board,ids)=>requests.push(...ids);
  api.mappings[TSR_ID].afterTavernSpellCast(actor,{hero:{tavernTier:state.tier},board:[],gameState:{cardsData:{
   getRandomMinionForTribe:(race,tier,excluded)=>{pools.push({race,tier,excluded});return token;}}}});
 }finally{api.handInventory.addCardsInHand=old;}
 const requested=requests.filter(e=>e===token).length;
 return castResourcePayout(state,source,actor.scriptDataNum1,requested,castInputEntityId,
  {resourceType:'MINION',race:'NAGA',maxTier:pools[0]?.tier});
}

function tsrVerify(s,a,b,owner){
 const type=s.family==='board-cast-resource'&&BOARD_CAST_RESOURCES.has(s.cardId)?'MINION'
  :s.family==='trinket-cast-resource'&&s.cardId===TSR_ID?'BATTLEGROUND_TRINKET':null;
 return !!type&&s.owner===owner
  &&[a,b].every(e=>e?.id===s.entityId&&e.cardId===s.cardId&&e.controller===owner&&e.zone==='PLAY'&&e.cardType===type
   &&slots.captured(e,2)===s.threshold)&&slots.captured(a,1)===s.remainingBefore&&slots.captured(b,1)===s.remainingAfter;
}

function tsrCapture(state,cardFor,rows=[...state.entities.values()]){
 return {...require('./activation-spell-payout').captureArrivalInventory(state,rows),
  generatedAcquisition:require('./triple-reward').captureGeneratedAcquisition(state,cardFor),rot:rot.capture(state,rows)};
}

function tsrReceipts(action,before,after){
 const resources=action.guideSpellExpected?.generatedResources??[],inventory=require('./activation-spell-payout'),
  p=before.guideSpellResourceInventory,q=after.guideSpellResourceInventory,groups=new Map();
 for(const r of resources){
  const key=JSON.stringify([r.sourceEntityId,r.generatedCardId??null]),rows=groups.get(key)??[];
  rows.push(r);groups.set(key,rows);
 }
 const records=[];
 for(const rows of groups.values()){
  const first=rows[0],{sourceEntityId:sourceId,generatedCardId}=first,arrivals=rows.reduce((n,r)=>n+r.arrivals,0),
   isRot=rot.ids.has(first.sourceCardId),rotProof=isRot&&rot.arrivalProof(action,first,p,q),
   matchesSource=e=>e.creator===sourceId&&(!generatedCardId||e.cardId===generatedCardId),
   old=new Set((p?.hand||[]).map(idOf)),added=(after.handCards||[]).filter(e=>!old.has(e.id)&&matchesSource(e)),
   handBefore=(p?.hand||[]).map(inventory.handRow).sort((a,b)=>a.id-b.id),requested=rows.reduce((n,r)=>n+r.requested,0),
   tavern=first.resourceType==='TAVERN_SPELL',actualCount=tavern||isRot?added.length:arrivals,
   acceptCard=(r,body)=>{const c=catalog[r.cardId]?.printed;
    if(isRot)return r.cardId===rot.OOZE&&r.cardType==='MINION'&&rotProof&&rotProof(body);
    if(tavern)return ['SPELL','BATTLEGROUND_SPELL'].includes(r.cardType)&&['SPELL','BATTLEGROUND_SPELL'].includes(c?.type)
     &&c.set==='BATTLEGROUNDS'&&(generatedCardId?c.rawTags.SPELL_SCHOOL===9:c.rawTags.IS_BACON_POOL_SPELL===1);
    return r.cardType==='MINION'&&c?.type==='MINION'&&c.set==='BATTLEGROUNDS'&&integer(c.tier)&&c.tier>=1
     &&c.tier<=first.maxTier&&(c.races||[]).some(t=>t==='NAGA'||t==='ALL');},
   ordinary=!!p&&!!q&&actualCount>0&&actualCount<=requested&&inventory.verifyArrivals({
    handBefore,arrivals:actualCount,owner:first.owner,sourceEntityId:sourceId},p,q,
    {...before,handCards:handBefore},{...after,handCards:(after.handCards||[]).filter(e=>old.has(e.id)||matchesSource(e))},
    {removedEntityId:action.entityId,acceptCard}),
   acquisition=!tavern&&!isRot&&!ordinary&&p&&q&&arrivals>0?require('./triple-reward').verifyGeneratedAcquisition({handBefore,arrivals,requested,
    owner:first.owner,sourceEntityId:sourceId,sourceCardId:TSR_ID,handMax:p.handMax,heroCardId:p.generatedAcquisition?.heroCardId},p,q,
    before,after,{creatorIds:[sourceId],acceptCard,removedEntityId:action.entityId,receiptAction:action}):null,
   rewardObserved=ordinary||acquisition?.confirmed===true;
  records.push({sourceEntityId:sourceId,sourceCardId:first.sourceCardId,requested,expectedArrivals:arrivals,
   ...(generatedCardId?{generatedCardId}:{}),
   counterObserved:true,rewardObserved,actualGainConfirmed:rewardObserved,trainingLabel:false,
   arrivals:acquisition?.confirmed?acquisition.incomingIds.map(entityId=>({entityId,cardId:q.generatedAcquisition.rows.find(r=>r.id===entityId).cardId}))
    :ordinary?added.map(e=>({entityId:e.id,cardId:e.cardId,...(isRot?{
     discardStats:[1,2].map(slot=>slots.read(q.hand.find(h=>idOf(h)===e.id),slot).value)}:{})})):[],
   ...(acquisition?.confirmed?{goldenEntityIds:acquisition.goldenIds,merges:acquisition.merges,consumedBoardCopies:acquisition.consumedBoardCopies}:{}),
   scope:acquisition?.confirmed?'source-attributed-random-Naga-arrival-and-triple'
    :rewardObserved?(isRot?'source-attributed-growing-ooze-arrival':generatedCardId?'source-attributed-known-Tavern-spell-copy'
     :tavern?'source-attributed-random-Tavern-spell-arrival':'source-attributed-random-Naga-arrival')
    :arrivals?'counter-only; reward-unattributed':'counter-only; no-free-hand-slot'});
 }
 action.spellGeneratedResourceReceipt={records};
 return records;
}

const trinketSpellResource={ID:TSR_ID,BOARD_CAST_RESOURCES,inspect:tsrInspect,project:tsrProject,boardCastResourceInspect,
 projectBoardCastResource,verify:tsrVerify,capture:tsrCapture,receipts:tsrReceipts};

// ── Section 7: travel-voucher ───────────────────────────────────────────────
const TV_ID=current.TRAVEL_VOUCHER,TV_RULE=catalog[TV_ID],
 tvGoldTags=['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'];

function tvGreater(cardId){
 const card=catalog[cardId]?.printed;
 return card?.type==='BATTLEGROUND_TRINKET'&&card.set==='BATTLEGROUNDS'&&card.rawTags.SPELL_SCHOOL===12;
}

function tvCountdown(source,owner){
 if(source?.cardId!==TV_ID||source.tags.CONTROLLER!==owner||source.tags.BACON_TRINKET!==1
  ||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return null;
 const remaining=slots.read(source,1).value;
 return integer(remaining)&&remaining<=TV_RULE.printed.scriptSlots[0]?remaining:null;
}

function tvCanDefer(source,offer){
 return tvCountdown(source,offer.playerId)===0&&offer.countMin===1&&offer.countMax===1
  &&offer.entities.every(e=>tvGreater(e.cardId));
}

function tvSourceFrame(f,choice){
 return f.type==='TRIGGER'&&f.cardId===TV_ID&&f.entityId===choice.sourceEntityId&&f.owner===choice.playerId
  &&f.channel==='PowerTaskList'&&f.taskListId===choice.taskList&&f.effectIndex===17;
}

function tvCaptureSelection(state,choice,selected){
 const source=state.entities.get(choice.sourceEntityId),scope=_reqBgChoice().ownedRecruitChoiceScope(state,choice),
  ledger=state.parser.lifeResourceLedger();
 if(!scope||tvCountdown(source,scope.playerId)!==0||selected.length!==1
  ||!choice.cardIds.every(tvGreater))return null;
 const index=choice.entityIds.indexOf(selected[0]),result=state.entities.get(selected[0]),t=result?.tags,
  frame=ledger.frames.findLast(f=>tvSourceFrame(f,choice));
 if(!frame||index<0||result?.cardId!==choice.cardIds[index]||t.CONTROLLER!==scope.playerId
  ||t.ZONE!=='SETASIDE'||t.CARDTYPE!=='BATTLEGROUND_TRINKET'||t.SPELL_SCHOOL!==12
  ||t.CREATOR!==source.id||t.CREATOR_DBID!==TV_RULE.identity.dbfId)return null;
 const player=state.entities.get(state.humanPlayer()?.entityId),resources=Object.fromEntries(tvGoldTags.map(k=>
  [k,current.currentTag(player,k)&&integer(player?.tags[k])?player.tags[k]:null])),
  price=current.currentTag(result,'COST')&&result.tagSources?.COST?.channel==='PowerTaskList'&&integer(t.COST)?t.COST:null;
 return {line:state.parser.lineNumber,frameId:frame.frameId,playerEntityId:player?.id??null,
  selectedEntityId:result.id,selectedCardId:result.cardId,remaining:0,price,resources,mark:ledger.watermark()};
}

function tvPayment(state,capture,choice,changeLine){
 if(!(capture.price>0)||!Object.values(capture.resources).every(integer))return null;
 const observed=state.parser.lifeResourceEvidenceSince(capture.mark);
 if(!observed.known)return null;
 const rows=observed.events.filter(e=>e.entityId===capture.playerEntityId&&e.owner===choice.playerId
  &&e.gameTurn===choice.turn&&e.channel==='PowerTaskList'&&e.line>capture.line&&e.line<=changeLine
  &&tvGoldTags.includes(e.tag)&&e.prev!==e.value);
 if(!rows.length||!rows.every(e=>e.sourceWindow?.completed&&e.sourceWindow.frameId===capture.frameId))return null;
 const sums={...capture.resources};
 for(const e of rows){
  if(e.prev!==sums[e.tag]||!integer(e.value))return null;
  sums[e.tag]=e.value;
 }
 const gold=r=>r.RESOURCES+r.TEMP_RESOURCES-r.RESOURCES_USED;
 const before=gold(capture.resources),after=gold(sums);
 return before>=capture.price&&before-after===capture.price?{status:'confirmed',goldBefore:before,goldAfter:after,
  goldSpent:capture.price,sourceLines:rows.map(e=>e.line)}:null;
}

function tvReceipt(state,choice,outcome,cardFor){
 const scope=_reqBgChoice().ownedRecruitChoiceScope(state,choice),c=cardFor(TV_ID);
 if(!scope||choice.source!==TV_ID||c?.id!==TV_ID||c.dbfId!==TV_RULE.identity.dbfId||c.type!=='Battleground_trinket'
  ||c.set!=='Battlegrounds'||c.text!==TV_RULE.printed.templateText||!choice.cardIds.every(tvGreater))return null;
 const capture=choice.voucherSelection,source=state.entities.get(choice.sourceEntityId),
  stages=_reqScoutChoiceChain().selectionStages(choice,choice.sourceEntityId,scope.gameId,scope.turn,scope.playerId),
  result={schema:'travel-voucher-choice/v1',choiceId:choice.id,sourceEntityId:choice.sourceEntityId,sourceCardId:TV_ID,
   status:'choice-opened',selectionConfirmed:false,actualGainConfirmed:false,
   remaining:capture?.remaining??tvCountdown(source,scope.playerId),actorConfidence:outcome?.actorConfidence??'unknown'};
 if(!stages.sent||!stages.authoritative||stages.sentIds.length!==1||stages.authIds.length!==1)return result;
 const selected=stages.authIds[0],cardId=choice.cardIds[stages.optionIds.indexOf(selected)];
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:selected,selectedCardId:cardId});
 if(!capture||capture.selectedEntityId!==selected||capture.selectedCardId!==cardId)return result;
 result.quotedGold=capture.price;
 const ledger=state.parser.lifeResourceLedger(),closed=ledger.identityFrames.find(f=>f.frameId===capture.frameId
  &&tvSourceFrame(f,choice)&&f.completed&&f.completedAtSource?.line>capture.line),
  change=source?.trinketReplacementChanges?.find(r=>r.frameId===capture.frameId&&r.from===TV_ID&&r.to===cardId
   &&r.line>capture.line&&r.line<=closed?.completedAtSource.line);
 if(!change||ledger.streamId!==capture.mark.streamId||ledger.epoch!==capture.mark.epoch||ledger.lost
  ||source.tags.BACON_TRINKET!==1||!current.visible(source,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return result;
 const replacement=current.observedTrinketReplacement({entityId:choice.sourceEntityId,cardId:TV_ID,owner:scope.playerId},
  {watermark:choice.offerLine,trinkets:[]},{watermark:state.parser.lineNumber,trinkets:[source]});
 if(!replacement)return result;
 return {...result,status:'replacement-observed',actualGainConfirmed:true,replacementEntityId:replacement.id,
  replacementLine:change.line,sourceClosedLine:closed.completedAtSource.line,
  payment:tvPayment(state,capture,choice,change.line)??{status:'unobserved'}};
}

function tvClosedReceipt(state,block,cardFor){
 const choice=[...state.choiceHistory.values()].find(c=>c.voucherSelection?.frameId===block.frameId&&tvSourceFrame(block,c));
 if(!choice)return null;
 const row=tvReceipt(state,choice,null,cardFor);
 return row?.actualGainConfirmed?{type:'travelVoucherSettlement',gameId:state.gameId,turn:state.turn,
  frameId:block.frameId,trainingLabel:false,...row}:null;
}

const travelVoucher={canDefer:tvCanDefer,captureSelection:tvCaptureSelection,countdown:tvCountdown,
 receipt:tvReceipt,closedReceipt:tvClosedReceipt};

// ── Section 8: mystery-cube ─────────────────────────────────────────────────
const { CUBE_ID, CUBE_MARK, CUBE_ACTIVATION, cubeLesser, cubeFreeOffer } = require('../data/mystery-cube-offer');
const cubeGoldTags=['RESOURCES','TEMP_RESOURCES','RESOURCES_USED'];

function cubeActiveSource(frame,entities,frames){
 if(frame?.cardId!==CUBE_ACTIVATION||frame.type!=='POWER'||frame.channel!=='PowerTaskList')return null;
 const source=entities.get(frame.entityId),mark=entities.get(source?.tags?.CREATOR),
  trigger=frames.findLast(f=>f.frameId<frame.frameId&&f.entityId===mark?.id&&f.owner===frame.owner
   &&f.type==='TRIGGER'&&f.channel==='PowerTaskList'&&[0,1].includes(f.effectIndex));
 if(!trigger||source?.cardId!==CUBE_ACTIVATION||source.tags.CONTROLLER!==frame.owner||source.tags.CARDTYPE!=='SPELL'
  ||source.tags.ZONE!=='PLAY'||source.tags.CREATOR_DBID!==catalog[CUBE_MARK].identity.dbfId
  ||mark.tags.ZONE!=='PLAY'||mark.tags.CONTROLLER!==frame.owner
  ||!['CONTROLLER','CARDTYPE','ZONE','CREATOR','CREATOR_DBID'].every(k=>current.currentTag(source,k)))return null;
 return {source,mark,trigger};
}

function cubeChoiceScope(state,choice){
 if(state.turn%2!==1||!choice.taskListReachedAt)return null;
 return _reqBgChoice().ownedRecruitChoiceScope(state,{...choice,phase:'awaitingChoice'});
}

function cubeCanDefer(state,offer){
 if(offer.countMin!==1||offer.countMax!==1||offer.entities.length!==2||!offer.entities.every(e=>cubeLesser(e.cardId)))return false;
 for(const equipped of state.entities.values()){
  if(!equipped.cubeMarkerId||equipped.tags.CONTROLLER!==offer.playerId
   ||!current.visible(equipped,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))continue;
  const mark=state.entities.get(equipped.cubeMarkerId);
  if(mark?.tags.ZONE==='PLAY'&&mark.tags.CONTROLLER===offer.playerId)return true;
 }
 return false;
}

function cubeBindReplacement(parser,entity,to){
 if(!cubeLesser(entity.cardId)||!cubeLesser(to)||entity.tags.ZONE!=='PLAY'||entity.tags.BACON_TRINKET!==1)return null;
 const {frames}=parser.lifeResourceLedger(),frame=frames.findLast(f=>f.cardId===CUBE_ACTIVATION&&f.type==='POWER');
 const binding=cubeActiveSource(frame,parser.entities,frames);
 if(!binding||entity.tags.CONTROLLER!==frame.owner)return null;
 const first=entity.cardId===CUBE_ID&&binding.trigger.effectIndex===1;
 if(!first&&(entity.cubeMarkerId!==binding.mark.id||binding.trigger.effectIndex!==0))return null;
 entity.cubeMarkerId=binding.mark.id;
 frame.cubeReplacement={entityId:entity.id,from:entity.cardId,to,owner:frame.owner,markEntityId:binding.mark.id,
  sourceEntityId:frame.entityId,line:parser.appliedSource.line,cadence:first?'on-acquisition':'own-turn-start'};
 return 'mystery-cube';
}

function cubeCaptureSelection(state,choice,selected){
 const scope=cubeChoiceScope(state,choice),ledger=state.parser.lifeResourceLedger();
 if(!scope||choice.source!==CUBE_ACTIVATION||selected.length!==1||choice.entityIds.length!==2||!choice.cardIds.every(cubeLesser))return null;
 const frame=ledger.frames.findLast(f=>f.entityId===choice.sourceEntityId&&f.taskListId===choice.taskList),
  binding=cubeActiveSource(frame,state.entities,ledger.frames),option=state.entities.get(selected[0]);
 if(!binding||frame.owner!==scope.playerId||option?.tags.CONTROLLER!==scope.playerId||option.tags.ZONE!=='SETASIDE'
  ||option.tags.CARDTYPE!=='BATTLEGROUND_TRINKET'||option.tags.CREATOR!==frame.entityId
  ||option.tags.CREATOR_DBID!==catalog[CUBE_ACTIVATION].identity.dbfId
  ||option.cardId!==choice.cardIds[choice.entityIds.indexOf(option.id)])return null;
 const player=state.entities.get(state.humanPlayer()?.entityId),resources=cubeGoldTags.map(key=>
  current.currentTag(player,key)&&integer(player.tags[key])?player.tags[key]:null);
 return {frameId:frame.frameId,selectedEntityId:option.id,selectedCardId:option.cardId,markEntityId:binding.mark.id,
  observedQuote:current.currentTag(option,'COST')&&integer(option.tags.COST)?option.tags.COST:null,
  line:state.parser.lineNumber,resourceMark:ledger.watermark(),playerEntityId:player?.id??null,resources};
}

function cubeReceipt(state,choice,cardFor){
 const scope=cubeChoiceScope(state,choice),def=cardFor(CUBE_ID);
 if(!scope||choice.source!==CUBE_ACTIVATION||choice.entityIds.length!==2||!choice.cardIds.every(cubeLesser)
  ||def?.dbfId!==catalog[CUBE_ID].identity.dbfId||def.type!=='Battleground_trinket'||def.set!=='Battlegrounds'
  ||def.text!==catalog[CUBE_ID].printed.templateText)return null;
 const stages=_reqScoutChoiceChain().selectionStages(choice,choice.sourceEntityId,scope.gameId,scope.turn,scope.playerId),
  result={schema:'mystery-cube-choice/v1',choiceId:choice.id,sourceEntityId:choice.sourceEntityId,sourceCardId:CUBE_ACTIVATION,
   status:'choice-opened',selectionConfirmed:false,actualGainConfirmed:false,quotedGold:0};
 if(!stages.sent||!stages.authoritative||stages.sentIds.length!==1||stages.authIds.length!==1)return result;
 const selected=stages.authIds[0],cardId=choice.cardIds[stages.optionIds.indexOf(selected)],capture=choice.cubeSelection;
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:selected,selectedCardId:cardId});
 if(capture?.selectedEntityId!==selected||capture.selectedCardId!==cardId)return result;
 result.observedQuote=capture.observedQuote;
 const ledger=state.parser.lifeResourceLedger(),closed=ledger.identityFrames.find(f=>f.frameId===capture.frameId
  &&f.cardId===CUBE_ACTIVATION&&f.entityId===choice.sourceEntityId&&f.owner===scope.playerId&&f.completed),change=closed?.cubeReplacement,
  trinket=state.entities.get(change?.entityId);
 if(!change||change.to!==cardId||change.markEntityId!==capture.markEntityId||change.line<=capture.line
  ||change.line>closed.completedAtSource.line||trinket?.cardId!==cardId||trinket.tags.CONTROLLER!==scope.playerId
  ||trinket.tags.CREATOR!==choice.sourceEntityId||trinket.tags.CREATOR_DBID!==catalog[CUBE_ACTIVATION].identity.dbfId
  ||!current.visible(trinket,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))return result;
 const evidence=state.parser.lifeResourceEvidenceSince(capture.resourceMark),noPayment=evidence.known
  &&capture.resources.every(integer)&&!evidence.events.some(e=>e.entityId===capture.playerEntityId
   &&e.channel==='PowerTaskList'&&e.line<=change.line&&cubeGoldTags.includes(e.tag)&&e.prev!==e.value),
  goldBefore=noPayment?capture.resources[0]+capture.resources[1]-capture.resources[2]:null;
 return {...result,status:'replacement-observed',actualGainConfirmed:true,replacementEntityId:trinket.id,
  markerEntityId:change.markEntityId,replacedCardId:change.from,cadence:change.cadence,
  replacementLine:change.line,sourceClosedLine:closed.completedAtSource.line,
  payment:noPayment?{status:'confirmed',goldBefore,goldAfter:goldBefore,goldSpent:0}:{status:'unobserved'}};
}

function cubeClosedReceipt(state,block,cardFor){
 const choice=[...state.choiceHistory.values()].find(c=>c.cubeSelection?.frameId===block.frameId);
 if(!choice)return null;
 const row=cubeReceipt(state,choice,cardFor);
 return row?.actualGainConfirmed?{type:'mysteryCubeSettlement',gameId:state.gameId,turn:state.turn,
  frameId:block.frameId,trainingLabel:false,...row}:null;
}

const mysteryCube={ACTIVATION:CUBE_ACTIVATION,bindReplacement:cubeBindReplacement,canDefer:cubeCanDefer,
 freeOffer:cubeFreeOffer,captureSelection:cubeCaptureSelection,closedReceipt:cubeClosedReceipt,receipt:cubeReceipt};

// ── Section 9: old-candlestick ──────────────────────────────────────────────
const CS_EDITIONS={
 BG35_MagicItem_823:{timewarp:'lesser',spellSchool:'LESSER_TRINKET',poolTier:3},
 BG35_MagicItem_823t:{timewarp:'greater',spellSchool:'GREATER_TRINKET',poolTier:5},
};
const CS_CHRONUM_COST=2;

function csDefinition(card){
 const edition=CS_EDITIONS[card?.id],record=catalog[card?.id];
 if(!edition||card.dbfId!==record.identity.dbfId||card.type!=='Battleground_trinket'
  ||card.set!=='Battlegrounds'||card.spellSchool!==edition.spellSchool||card.text!==record.printed.templateText)return null;
 return {selection:'discover',kind:'timewarped-minion',timewarp:edition.timewarp,chronumCost:CS_CHRONUM_COST};
}

function csIsSourceFrame(frame){
 return frame.type==='TRIGGER'&&frame.channel==='PowerTaskList'&&Object.hasOwn(CS_EDITIONS,frame.cardId);
}

function csOfferBinding(state,history){
 const choiceOut=_reqBgChoice(),scope=choiceOut.ownedRecruitChoiceScope(state,history);
 if(!scope||history.countMax!==1||history.countsObserved!==true||!history.taskListReachedAt)return null;
 if(!Object.hasOwn(CS_EDITIONS,state.entities.get(scope.sourceEntityId)?.cardId))return null;
 const ledger=state.parser.lifeResourceLedger();
 if(ledger.lost)return null;
 const frame=[...ledger.frames,...ledger.identityFrames].find(f=>csIsSourceFrame(f)
  &&f.entityId===scope.sourceEntityId&&f.owner===scope.playerId&&f.taskListId===history.taskList);
 if(!frame)return null;
 const dbfId=catalog[frame.cardId].identity.dbfId,{poolTier}=CS_EDITIONS[frame.cardId],
  offer=choiceOut.captureChoiceOffer(state,null,history);
 const offers=offer.entities.map(({id,cardId})=>{
  const unit=state.entities.get(id),printed=catalog[cardId]?.printed,t=unit?.tags;
  if(unit?.cardId!==cardId||printed?.type!=='MINION'||printed.set!=='BATTLEGROUNDS'
   ||printed.rawTags.BACON_TIMEWARPED!==1||printed.tier!==poolTier||printed.cost!==CS_CHRONUM_COST||t.CARDTYPE!=='MINION'
   ||t.CONTROLLER!==scope.playerId||t.CREATOR!==frame.entityId||t.CREATOR_DBID!==dbfId||t.BACON_TIMEWARPED!==1
   ||!unit.zoneTransitions?.some(z=>z.to==='SETASIDE'&&z.cardId===cardId&&z.channel==='PowerTaskList'
    &&z.causes?.some(f=>f.frameId===frame.frameId)))return null;
  return {id,cardId};
 });
 if(offers.some(o=>!o)||new Set(offers.map(o=>o.id)).size!==offers.length)return null;
 return {scope:{...scope,sourceCardId:frame.cardId},frame,offers};
}

function csLiveOffer(state,history){
 const binding=csOfferBinding(state,history);
 return binding?.offers.every(({id})=>{
  const unit=state.entities.get(id);
  return unit.tags.ZONE==='SETASIDE'&&unit.tags.COST===CS_CHRONUM_COST&&current.currentTag(unit,'COST');
 })?binding:null;
}

function csChoiceScope(state,history,cardFor){
 const binding=csLiveOffer(state,history);
 if(!binding||!csDefinition(cardFor(binding.frame.cardId)))return null;
 return {...binding.scope,offers:binding.offers};
}

function csCaptureSelection(state,history,ids){
 const binding=csLiveOffer(state,history);
 if(!binding||ids.length!==1||!binding.offers.some(o=>o.id===ids[0]))return null;
 const me=state.humanPlayer(),player=state.entities.get(me.entityId),max=player?.tags.MAXHANDSIZE;
 const held=[...state.entities.values()].filter(e=>e.tags.CONTROLLER===me.playerId&&e.tags.ZONE==='HAND').length;
 return {frameId:binding.frame.frameId,entityId:ids[0],line:state.parser.lineNumber,
  hand:Number.isSafeInteger(max)&&max>0&&current.currentTag(player,'MAXHANDSIZE')?{max,held}:null};
}

function csSelection(state,history,outcome,cardFor){
 const binding=csOfferBinding(state,history);
 if(!binding)return null;
 const {scope,frame,offers}=binding,rule=csDefinition(cardFor(frame.cardId));
 if(!rule)return null;
 const stages=_reqScoutChoiceChain().selectionStages(history,scope.sourceEntityId,scope.gameId,scope.turn,scope.playerId);
 const result={schema:'old-candlestick-discovery/v1',...rule,choiceId:scope.choiceId,
  sourceEntityId:scope.sourceEntityId,sourceCardId:scope.sourceCardId,frameId:frame.frameId,
  status:stages.sent?'selection-sent':'choice-opened',selectionConfirmed:false,actualGainConfirmed:false,
  actorConfidence:outcome?.actorConfidence??'unknown'};
 if(!stages.sent||!stages.authoritative||stages.sentIds.length!==1||stages.authIds.length!==1)return result;
 const selected=offers.find(o=>o.id===stages.authIds[0]),unit=state.entities.get(selected.id);
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:selected.id,selectedCardId:selected.cardId});
 if(!frame.completed)return result;
 const moves=unit.zoneTransitions.filter(z=>z.cardId===selected.cardId&&z.from==='SETASIDE'&&z.channel==='PowerTaskList'
  &&z.line>history.offerLine&&z.line<=frame.completedAtSource.line&&z.causes?.some(f=>f.frameId===frame.frameId));
 const arrival=moves.find(z=>z.to==='HAND');
 if(arrival)return {...result,status:'payout-observed',actualGainConfirmed:true,arrivalEntityId:selected.id,
  arrivalZone:'HAND',arrivalLine:arrival.line,
  currentCost:current.currentTag(unit,'COST')?unit.tags.COST??null:null};
 const taken=history.candlestickSelection,hand=taken?.hand;
 const burn=moves.find(z=>z.to==='GRAVEYARD'&&z.line>taken?.line);
 if(taken?.frameId===frame.frameId&&taken.entityId===selected.id&&hand&&hand.held===hand.max&&burn)
  return {...result,status:'overflow-observed',overflow:{line:burn.line,hand}};
 return result;
}

function csClosedDiscovery(state,block,cardFor){
 for(const history of state.choiceHistory.values()){
  if(history.taskList!==block.taskListId||history.sourceEntityId!==block.entityId)continue;
  const row=csSelection(state,history,null,cardFor);
  if(row?.frameId===block.frameId&&(row.actualGainConfirmed||row.status==='overflow-observed'))
   return {type:'oldCandlestickDiscovery',gameId:state.gameId,turn:state.turn,trainingLabel:false,...row};
 }
 return null;
}

const oldCandlestick={EDITIONS:CS_EDITIONS,definition:csDefinition,isSourceFrame:csIsSourceFrame,
 choiceScope:csChoiceScope,captureSelection:csCaptureSelection,selection:csSelection,closedDiscovery:csClosedDiscovery};

const RENEWAL_ID = 'BG36_MagicItem_411';
const RENEWAL_FACTS = catalog[RENEWAL_ID];

function renewalReceipt(state, choice, outcome, cardFor) {
 const scope = _reqBgChoice().ownedRecruitChoiceScope(state, choice);
 const card = cardFor(RENEWAL_ID);
 if (!scope || choice.source !== RENEWAL_ID || choice.countMax !== 1
  || card?.dbfId !== RENEWAL_FACTS.identity.dbfId || card.text !== RENEWAL_FACTS.printed.templateText
  || !require('./hero-power-selection').isHeroPowerChoice(choice.cardIds.map(cardId => ({cardId})), cardFor)) return null;

 const {playerId: owner, sourceEntityId, gameId, turn} = scope;
 const source = state.entities.get(sourceEntityId);
 if (source?.cardId !== RENEWAL_ID || source.tags.CONTROLLER !== owner || source.tags.BACON_TRINKET !== 1
  || !current.visible(source, {types: ['BATTLEGROUND_TRINKET'], zones: ['PLAY']})) return null;
 const stages = _reqScoutChoiceChain().selectionStages(choice, sourceEntityId, gameId, turn, owner);
 const result = {
  schema: 'second-hero-power-grant/v1', choiceId: choice.id, sourceEntityId, sourceCardId: RENEWAL_ID,
  status: 'selection-unobserved', selectionConfirmed: false, actualGainConfirmed: false,
  temporaryGoldGain: null, actorConfidence: outcome?.actorConfidence ?? 'unknown',
 };
 if (!stages.authoritative || stages.authIds.length !== 1) return result;

 const selectedEntityId = stages.authIds[0];
 const selectedCardId = choice.cardIds[stages.optionIds.indexOf(selectedEntityId)];
 Object.assign(result, {status: 'selection-observed', selectionConfirmed: true, selectedEntityId, selectedCardId});
 const selected = state.entities.get(selectedEntityId);
 const offer = selected?.zoneTransitions?.find(move => move.cardId === selectedCardId && move.to === 'SETASIDE'
  && move.channel === 'PowerTaskList' && move.taskListId === choice.taskList);
 const frame = offer?.causes.find(cause => cause.entityId === sourceEntityId && cause.cardId === RENEWAL_ID
  && cause.owner === owner && cause.type === 'TRIGGER' && cause.channel === 'PowerTaskList');
 if (!frame || selected.tags.CREATOR !== sourceEntityId) return result;

 const amount = slots.read(source, 1).value ?? RENEWAL_FACTS.printed.scriptSlots[0];
 const ledger = state.parser.lifeResourceLedger();
 const coins = ledger.events.find(event => event.owner === owner && event.tag === 'TEMP_RESOURCES' && event.gameTurn === turn
  && event.channel === 'PowerTaskList' && integer(event.prev) && event.value - event.prev === amount
  && event.leafCardId === RENEWAL_ID && event.sourceWindow?.completed && event.sourceWindow.frameId === frame.frameId);
 if (coins) Object.assign(result, {temporaryGoldGain: amount, temporaryGoldLine: coins.line});

 const powers = state.heroPowersOf(owner).filter(power => current.visible(power, {types: ['HERO_POWER'], zones: ['PLAY']}));
 const retainedPowerEntityIds = powers.filter(power => power.zoneTransitions?.findLast(move => move.to === 'PLAY')?.line < frame.line)
  .map(power => power.id);
 const installed = powers.find(power => power.cardId === selectedCardId && power.tags.CREATOR === sourceEntityId
  && power.zoneTransitions?.some(move => move.cardId === selectedCardId && move.to === 'PLAY' && move.line > offer.line
   && move.channel === 'PowerTaskList' && move.causes?.some(cause => cause.frameId === frame.frameId)));
 if (!installed || !retainedPowerEntityIds.length) return result;
 return {...result, status: 'additional-power-observed', actualGainConfirmed: true,
  frameId: frame.frameId, activePowerEntityId: installed.id, retainedPowerEntityIds};
}

const lightOfRenewal = {ID: RENEWAL_ID, receipt: renewalReceipt};

module.exports={azerothGlobe,discardGemTrinket,runeOfTransmutation,wisdomSupply,combatTimepiece,
 trinketSpellResource,travelVoucher,mysteryCube,oldCandlestick,lightOfRenewal};
