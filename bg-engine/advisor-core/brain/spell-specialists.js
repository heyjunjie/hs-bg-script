'use strict';
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqSdkEndTurn = () => require('./sdk-end-turn');

const {isDeepStrictEqual:equal}=require('node:util'),
 slots=require('../data/current-script-slots'),
 current=require('../data/current-visible-state'),
 runtime=require('./spell-runtime-context'),
 powerActivity=require('../data/current-hero-power'),
 {ownedRecruitChoiceScope}=require('../bg-choice'),
 {selectionStages}=require('./scout-choice-chain'),
 catalog=require('../data/card-catalog.json').records,
 bonusKeywords=Object.values(require('../data/current-bonus-keywords').fields);

const integer=n=>Number.isSafeInteger(n)&&n>=0,
 idOf=e=>e?.id??e?.entityId,
 plain=s=>String(s??'').replace(/<[^>]*>|\s/g,'');

// ── Section 1: bubble-crown ─────────────────────────────────────────────────
const BUBBLE_ID='BG35_MagicItem_920',BUBBLE_READY=32,BUBBLE_FACTS=catalog[BUBBLE_ID];

function captureBubbleCrown(e){
 const key=['TRIGGER_VISUAL',String(BUBBLE_READY),'UNKNOWN_'+BUBBLE_READY].find(k=>Object.hasOwn(e?.tags||{},k));
 return key&&[0,1].includes(e.tags[key])&&current.currentTag(e,key)
  &&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']})
  ?{readyTag:key,ready:e.tags[key],remaining:slots.read(e,1).value,
    attack:slots.read(e,3).value,health:slots.read(e,5).value}:null;
}

function inspectBubbleCrown(e,owner,cardFor){
 const c=cardFor(BUBBLE_ID),input=captureBubbleCrown(e);
 if(e?.cardId!==BUBBLE_ID||!input||e.tags.CONTROLLER!==owner||e.tags.SILENCED||e.tags.DORMANT
  ||c?.id!==BUBBLE_ID||c.dbfId!==BUBBLE_FACTS.identity.dbfId||c.type!=='Battleground_trinket'||c.set!=='Battlegrounds'
  ||plain(c.text)!==plain(BUBBLE_FACTS.printed.templateText??BUBBLE_FACTS.printed.text)
  ||BUBBLE_FACTS.printed.scriptSlots.some((n,i)=>(c.scriptNums?.[i]??null)!==n))return null;
 if(input.ready){
  if(![input.remaining,input.attack,input.health].every(integer)||input.remaining<1)return null;
  const rendered=String(c.text).replace(/\{(\d+)\}/g,(_,n)=>slots.read(e,Number(n)+1).value),
   texts=[c.text,rendered,...String(c.text).split('@'),...rendered.split('@')].map(plain);
  if([e.tags.CARDTEXT,e.cardText].some(t=>t!=null&&!texts.includes(plain(t))))return null;
 }
 return {family:'before-cast-quality',entityId:idOf(e),cardId:BUBBLE_ID,owner,callbackPhase:'onBeforeTavernSpellCast',input};
}

function applyBubbleCrown(state,cardFor,castSource){
 const equipped=(state.trinkets||[]).filter(e=>e.cardId===BUBBLE_ID&&!e.tags?.SILENCED&&!e.tags?.DORMANT);
 if(!equipped.length)return {status:'deterministic',nextState:state,events:[]};
 const bound=equipped.map(e=>inspectBubbleCrown(e,state.playerId,cardFor));
 if(bound.some(s=>!s))return {status:'observation-boundary',reasons:['bubble-crown-current-state-unobserved']};
 const draft=require('./state-semantics').makeSearchState(state),sources=[],events=[];
 for(const source of bound){
  const {input}=source,actor={cardId:BUBBLE_ID,entityId:source.entityId,scriptDataNum1:input.remaining,tags:{[BUBBLE_READY]:input.ready}},
   hero={globalInfo:{TavernSpellAttackBuff:0,TavernSpellHealthBuff:0}};
  _reqSdkEndTurn().sdk().mappings[BUBBLE_ID].onBeforeTavernSpellCast(actor,{hero,source:hero});
  const completed=input.ready===1&&actor.tags[BUBBLE_READY]===0,
   delta={TavernSpellAttackBuff:completed?input.attack:0,TavernSpellHealthBuff:completed?input.health:0};
  draft.trinkets=draft.trinkets.map(e=>idOf(e)!==source.entityId?e:{...e,tags:{...e.tags,
   [input.readyTag]:actor.tags[BUBBLE_READY],...(input.ready?{TAG_SCRIPT_DATA_NUM_1:actor.scriptDataNum1}:{})}});
  const known=_reqGlobalInfoState().select(draft);
  for(const [key,value]of Object.entries(delta))if(value&&integer(known?.[key]))
   draft.globalInfo={...draft.globalInfo,[key]:known[key]+value};
  castSource=require('./tavern-spell-primary').projectQualityChange(draft,delta,cardFor,castSource)??castSource;
  sources.push({...source,casts:1,afterReady:actor.tags[BUBBLE_READY],afterRemaining:actor.scriptDataNum1,qualityDelta:delta});
  events.push({kind:'before-cast-quality',sourceEntityId:source.entityId,sourceCardId:BUBBLE_ID,
   beforeRemaining:input.remaining,afterRemaining:actor.scriptDataNum1,completed,qualityDelta:delta});
 }
 return {status:'deterministic',nextState:draft,events,trinketCastSources:sources,castSource};
}

function verifyBubbleCrown(source,a,b,owner){
 if(source.family!=='before-cast-quality'||source.cardId!==BUBBLE_ID||source.owner!==owner
  ||![a,b].every(e=>e?.id===source.entityId&&e.cardId===BUBBLE_ID&&e.controller===owner&&e.zone==='PLAY'
   &&e.cardType==='BATTLEGROUND_TRINKET'&&e.bubbleCrownState))return false;
 const before=a.bubbleCrownState,after=b.bubbleCrownState;
 if(before.ready!==source.input.ready||after.ready!==source.afterReady)return false;
 if(!source.input.ready)return after.ready===0;
 return ['remaining','attack','health'].every(k=>before[k]===source.input[k])
  &&(source.afterReady===0||after.remaining===source.afterRemaining);
}

const bubbleCrown={ID:BUBBLE_ID,capture:captureBubbleCrown,inspect:inspectBubbleCrown,apply:applyBubbleCrown,verify:verifyBubbleCrown};

// ── Section 2: deep-blues ───────────────────────────────────────────────────
const DB_FIELD='DeepBluesPlayed',DB_IDS=new Set(['BG26_502t','BG26_502_Gt']),
 DB_SOURCES=new Set([...DB_IDS,'BG26_502','BG26_502_G']);

function dbCounter(ctx){const n=_reqGlobalInfoState().select(ctx)?.[DB_FIELD];return integer(n)?n:null;}

function dbCastNative(api,impl,input,{pair,observedCounter}){
 const baseline=observedCounter??0,info=input.hero.globalInfo,had=Object.hasOwn(info,DB_FIELD),old=info[DB_FIELD],
  original=api.stats.modifyStats;let after;
 info[DB_FIELD]=baseline;
 api.stats.modifyStats=function(target,source,attack,health,...rest){
  return original.call(this,target,source,...(target===input.target&&source===input.source?pair:[attack,health]),...rest);
 };
 try{impl.castTavernSpell(input.spellCardId,input);}finally{
  after=info[DB_FIELD];if(had)info[DB_FIELD]=old;else delete info[DB_FIELD];api.stats.modifyStats=original;
 }
 const increment=after-baseline;
 return {increment,counterBefore:observedCounter,counterAfter:observedCounter===null?null:after};
}

function advanceDeepBluesParameters(rows,increment,owner){
 const changes=[];
 const next=(rows||[]).map(e=>{
  if(!DB_SOURCES.has(e.cardId)||e.tags?.CONTROLLER!==owner
   ||!current.visible(e,{types:DB_IDS.has(e.cardId)?['SPELL']:['MINION'],zones:['HAND','PLAY']})&&!require('./minion-copy').isCopiedProjection(e))return e;
  const before=[slots.read(e,1).value,slots.read(e,2).value];if(!before.every(integer))return e;
  const step=catalog[e.cardId].printed.scriptSlots.slice(0,2),after=before.map((n,i)=>n+step[i]*increment),text=catalog[e.cardId].printed.templateText;
  changes.push({entityId:idOf(e),cardId:e.cardId,owner,zone:e.tags.ZONE,before,after});
  return {...e,...(e.cardText!=null?{cardText:text}:{}),scriptDataNum1:after[0],scriptDataNum2:after[1],tags:{...e.tags,
   TAG_SCRIPT_DATA_NUM_1:after[0],TAG_SCRIPT_DATA_NUM_2:after[1],...(e.tags.CARDTEXT!=null?{CARDTEXT:text}:{})}};
 });return {next,changes};
}

function dbApply(ctx,projection,spell){
 const rows=[];for(const zone of ['board','hand']){const r=advanceDeepBluesParameters(ctx[zone],projection.increment,ctx.playerId);ctx[zone]=r.next;rows.push(...r.changes);}
 if(projection.counterAfter!==null)ctx.globalInfo={...ctx.globalInfo,[DB_FIELD]:projection.counterAfter};
 const result={...projection,sourceEntityId:idOf(spell),sourceCardId:spell.cardId,rows,basis:'fixed-native-counter-delta',actualObserved:false};
 ctx.flags={...ctx.flags,deepBluesProgression:[...ctx.flags?.deepBluesProgression||[],result]};return result;
}

function dbExpectedExtra(prior,projection,owner){
 return {...prior,hand:advanceDeepBluesParameters(prior.hand,projection.increment,owner).next,
  ...(projection.counterAfter!==null?{globalInfo:{...prior.globalInfo,[DB_FIELD]:projection.counterAfter}}:{})};
}

function dbExpectation(before,after,spell){
 const steps=(after.flags?.deepBluesProgression||[]).slice(before.flags?.deepBluesProgression?.length??0);if(!steps.length)return null;
 const rows=new Map();for(const step of steps)for(const row of step.rows)if(row.entityId!==idOf(spell)){
  const old=rows.get(row.entityId);rows.set(row.entityId,old?{...old,after:row.after}:row);
 }
 return {sourceEntityId:idOf(spell),sourceCardId:spell.cardId,casts:steps.length,increment:steps.reduce((n,s)=>n+s.increment,0),
  counterBefore:steps[0].counterBefore,counterAfter:steps.at(-1).counterAfter,rows:[...rows.values()],basis:'fixed-native-counter-delta'};
}

function dbCapture(state,expected,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return {counter:ctx?dbCounter(ctx):null,rows:expected.rows.map(r=>{
  const raw=state.entities.get(r.entityId),e=raw&&(state.currentEntity?.(raw)||raw);return {entityId:r.entityId,cardId:e?.cardId,owner:e?.tags?.CONTROLLER,zone:e?.tags?.ZONE,
   pair:[slots.read(e,1).value,slots.read(e,2).value]};
 })};
}

function dbVerify(action,before,after){
 const expected=action.guideSpellExpected?.deepBluesProgression;if(!expected)return true;
 const a=before.deepBluesProgression,b=after.deepBluesProgression;
 if(!a||!b||expected.counterBefore!==null&&(a.counter!==expected.counterBefore||b.counter!==expected.counterAfter))return false;
 for(const row of expected.rows){const p=a.rows.find(r=>r.entityId===row.entityId),q=b.rows.find(r=>r.entityId===row.entityId);
  if(!p||!q||[p,q].some(r=>r.cardId!==row.cardId||r.owner!==row.owner||r.zone!==row.zone)
   ||p.pair.some((n,i)=>n!==row.before[i])||q.pair.some((n,i)=>!integer(n)||n<row.after[i]))return false;
 }
 action.deepBluesReceipt={status:expected.rows.length||expected.counterBefore!==null?'confirmed-current-primary-and-visible-progression':'confirmed-current-primary; future-progression-unobserved',
  counterObserved:expected.counterBefore!==null,visibleProgressionEntities:expected.rows.map(r=>r.entityId),trainingLabel:false};return true;
}

const deepBlues={IDS:DB_IDS,counter:dbCounter,castNative:dbCastNative,apply:dbApply,
 expectedExtra:dbExpectedExtra,expectation:dbExpectation,capture:dbCapture,verify:dbVerify};

// ── Section 3: staff-of-enrichment ──────────────────────────────────────────
const staffRule=require('../data/tavern-spell-mechanisms.json').rules.BG28_886,
 STAFF_ID='BG28_886',STAFF_KIND='permanent-all-shop-stats';

function staffDefinitionMatches(card){
 return require('./tavern-spell-primary').primaryDefinitionMatches(STAFF_ID,card);
}

function staffAmounts(entity){
 if(entity?.cardId!==STAFF_ID||!['SPELL','BATTLEGROUND_SPELL'].includes(entity.tags?.CARDTYPE)||!slots.unused(entity,3))return null;
 const attack=slots.read(entity,1).value,health=slots.read(entity,2).value;
 if(!integer(attack)||!integer(health))return null;
 const rendered=staffRule.sourceText.replace('{0}',String(attack)).replace('{1}',String(health));
 if([entity.tags.CARDTEXT,entity.cardText].some(t=>t!=null&&t!==staffRule.sourceText&&t!==rendered))return null;
 return {attack,health};
}

function staffCurrentShopRows(node){
 const rows=node.shop.filter(e=>e.tags.CARDTYPE==='MINION');
 if(!integer(node.botPlayerId)||rows.some(e=>e.tags.CONTROLLER!==node.botPlayerId||e.tags.ZONE!=='PLAY'
  ||!['ATK','HEALTH'].every(k=>integer(e.tags[k])&&current.currentTag(e,k))))return null;
 return rows;
}

function staffProjectCurrentShop(node,source,binding,{cardFor,cards=null}={}){
 const rows=staffCurrentShopRows(node);
 if(!rows)return {status:'observation-boundary',reasons:['staff-current-shop-unobserved']};
 const result=require('./hand-keyword-primary').projectNative(node,{...binding,duration:'permanent'},null,source,cardFor,
  {cards,applyKeyword:false,statOperations:rows.map(e=>({targetId:idOf(e),targetZone:'SHOP',...binding}))});
 if(!result.nextState)return result;
 const nextState=result.nextState;
 nextState.shopRaceBuffs=require('./shop-race-buff-ledger').plannedAllShop(nextState.shopRaceBuffs,nextState,idOf(source),binding);
 return {...result,nextState,events:result.events.map(event=>event.zone==='shop'?{...event,kind:STAFF_KIND,
  sourceEntityId:idOf(source),sourceCardId:STAFF_ID,casterCardId:source.cardId,
  targetCardId:rows.find(e=>idOf(e)===event.targetId)?.cardId}:event)};
}

function staffProject(node,effect,source,cardFor,{cards=null}={}){
 const binding=staffAmounts(source),context=runtime.stamp(node);
 if(!binding||!context||!staffDefinitionMatches(cardFor(STAFF_ID))||source.tags.CONTROLLER!==node.playerId||source.tags.ZONE!=='HAND'
  ||effect.attack!==binding.attack||effect.health!==binding.health)return {status:'observation-boundary',reasons:['staff-current-primary-unobserved']};
 return staffProjectCurrentShop(node,source,binding,{cardFor,cards});
}

function staffForecast(node,action,cardFor,cards){
 const source=node.hand.find(e=>idOf(e)===action.entityId&&e.cardId===STAFF_ID);
 if(action.kind!=='play'||action.target!=null||!source||!staffAmounts(source)||!staffDefinitionMatches(cardFor(STAFF_ID)))return null;
 const effect={kind:'persistent-all-shop-stats',...staffAmounts(source),duration:'permanent',resourceDuration:'match'};
 const result=require('./effect-transition').forecastSpellWithBoardTriggers(node,effect,null,cardFor,source,{cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor)});
 if(!result.nextState||result.status!=='deterministic'&&!result.knownPrefix)return null;
 const entry=result.nextState.shopRaceBuffs?.entries?.find(e=>e.sourceEntityId===action.entityId&&e.effectKind===STAFF_KIND&&e.status==='planned-cast');
 if(!entry)return null;
 const rows=node.shop.filter(e=>e.tags.CARDTYPE==='MINION').map(e=>{
  const after=result.nextState.shop.find(v=>idOf(v)===idOf(e));
  return {entityId:idOf(e),cardId:e.cardId,owner:e.tags.CONTROLLER,before:{attack:e.tags.ATK,health:e.tags.HEALTH},
   attack:after.tags.ATK-e.tags.ATK,health:after.tags.HEALTH-e.tags.HEALTH};
 });
 const expected={schema:'staff-of-enrichment/v1',context:runtime.stamp(node),sourceEntityId:idOf(source),sourceCardId:STAFF_ID,dbfId:staffRule.dbfId,
  owner:node.playerId,...staffAmounts(source),rows,castCount:result.castCount??1,scope:'current visible shop recipients; match effect installation and later inventory observed separately'};
 const growth=require('./guide-spell-growth').spellExpectation(result,node,source,null);
 return {expected,result,growth};
}

function staffInspect(node,action,cardFor,cards=null){return staffForecast(node,action,cardFor,cards)?.expected??null;}

function staffValidateAction(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor);return !!ctx&&!!action.staffOfEnrichmentExpected&&equal(staffInspect(ctx,action,cardFor,cards),action.staffOfEnrichmentExpected);
}

function staffBuildCandidates({brain,ctx,entity,action,durationMs}){
 const cache=new WeakMap(),bind=node=>{
  if(!cache.has(node))cache.set(node,staffForecast(node,action,id=>brain.card(id),brain.cards));
  return cache.get(node);
 },actionForState=node=>{const row=bind(node);return row?{...action,cardId:STAFF_ID,target:null,spellSource:'tavern',staffOfEnrichmentExpected:row.expected,
  ...(row.growth?{guideSpellExpected:row.growth}:{}),reason:'强化当前酒馆随从并记录本局持续增益，到账后重新评估购买'}:null;};
 const first=actionForState(ctx);if(!first)return [];
 return [{action:first,handEntity:idOf(entity),cost:0,utility:0,durationMs,terminal:true,modelBoundary:'staff-current-shop-and-installation-require-observation',
  actionForState,validate:node=>!!bind(node),apply:(draft,node)=>{const row=bind(node);return !!row&&require('./spell-forecast-state')
   .applySpellForecast(draft,row.result,{sourceEntityId:idOf(entity),allowKnownPrefix:true,prefix:'staff-of-enrichment'});}}];
}

const staffOfEnrichment={ID:STAFF_ID,KIND:STAFF_KIND,definitionMatches:staffDefinitionMatches,amounts:staffAmounts,
 project:staffProject,projectCurrentShop:staffProjectCurrentShop,currentShopRows:staffCurrentShopRows,
 inspect:staffInspect,validateAction:staffValidateAction,buildCandidates:staffBuildCandidates};

// ── Section 4: random-shop-golden ───────────────────────────────────────────
const RSG_CARD='BG28_830',handSpells=()=>require('./hand-known-spells');

function rsgBinding(ctx,sourceId,cardFor){
 const source=ctx.hand.find(e=>e.id===sourceId&&e.cardId===RSG_CARD),context=runtime.stamp(ctx);
 if(!context||!source||source.tags.CONTROLLER!==ctx.playerId||!handSpells().definitionBound(source,{card:cardFor}))return null;
 const offers=ctx.shop.flatMap(e=>{
  if(e.tags.CONTROLLER!==ctx.botPlayerId)return [];
  const pair=require('./golden-hammer').goldenPair(e,{getCard:cardFor});
  return pair?[{entityId:e.id,cardId:e.cardId,goldenCardId:pair.golden.id,
   printedGain:pair.golden.attack+pair.golden.health-pair.normal.attack-pair.normal.health}]:[];
 });
 if(!offers.length)return null;
 return {schema:'random-shop-golden/v1',context,sourceEntityId:sourceId,sourceCardId:RSG_CARD,shopOwner:ctx.botPlayerId,offers};
}

function rsgBuildCandidates({ctx,brain,action,entity,durationMs}){
 if(action.target!=null||action.targets?.length)return [];
 const cardFor=id=>brain.card(id);
 const bind=node=>{
  const expected=rsgBinding(node,entity.id,cardFor);if(!expected)return null;
  const a={...action,target:null,cardId:RSG_CARD,randomShopGoldenExpected:expected,spellSource:'tavern',reason:'点金之触使随机酒馆随从变金；看清报价后再决定是否购买'};
  const input=require('./spell-action-preflight').terminalBinding(a,node,cardFor,{cards:brain.cards});
  return input?{...a,terminalCastExpected:input}:null;
 };
 const a=bind(ctx);return a?[{action:a,actionForState:bind,validate:node=>!!bind(node),cost:0,utility:0,durationMs,
  handEntity:entity.id,informationSearch:true,terminal:true,modelBoundary:'random-current-shop-form-requires-observation'}]:[];
}

function rsgValidate(state,action,cardFor){
 const ctx=runtime.fromState(state,cardFor);
 return action.target==null&&!!ctx&&equal(rsgBinding(ctx,action.entityId,cardFor),action.randomShopGoldenExpected);
}

function rsgCapture(state,action,cardFor){
 const use=handSpells().captureHandUse(state,action,cardFor),e=action.randomShopGoldenExpected,
  scout=require('./scout-sale-effect');
 return {use,forms:e.offers.flatMap(o=>{
  const raw=state.entities.get(o.entityId),v=raw&&state.currentEntity(raw),change=raw?.shopGoldenChange??null;
  const stillOffered=v?.tags.ZONE==='PLAY'&&v.tags.CONTROLLER===e.shopOwner;
  const changedInShop=change?.changedInZone==='PLAY'&&change.changedController===e.shopOwner;
  return stillOffered||changedInShop?[{entityId:v.id,cardId:v.cardId,change,stillOffered,changedInShop,
   ...(scout.SCOUT_IDS.has(v.cardId)?{discoverTier:scout.discoverTier(v)}:{})}]:[];
 })};
}

function rsgVerify(action,before,after){
 const e=action.randomShopGoldenExpected,p=before.randomShopGoldenProof,q=after.randomShopGoldenProof;
 if(!p||!q)return 'unobserved';
 const results=[],closedPrimaryPlays=new Set();
 for(const offer of e.offers){
  const old=p.forms.find(f=>f.entityId===offer.entityId),now=q.forms.find(f=>f.entityId===offer.entityId),event=now?.change;
  if(!old?.stillOffered||old.cardId!==offer.cardId||event?.sourceEntityId!==e.sourceEntityId||event.owner!==e.context.playerId
    ||!(now.changedInShop||now.stillOffered&&now.cardId===offer.goldenCardId)
    ||event.from!==old.cardId||event.to!==offer.goldenCardId||event.frameLine<=p.use.line||event.line<=event.frameLine||event.line>q.use.line)continue;
  const discoverTier=Object.hasOwn(old,'discoverTier')?{before:old.discoverTier,after:now.discoverTier??null,
   matched:old.discoverTier!=null&&now.discoverTier!=null?old.discoverTier===now.discoverTier:null}:null;
  results.push({entityId:offer.entityId,from:event.from,to:event.to,line:event.line,...(discoverTier?{discoverTier}:{})});
  if(event.playFrameId!=null&&!q.use.openFrameIds?.includes(event.frameId))closedPrimaryPlays.add(event.playFrameId);
 }
 const retired=['GRAVEYARD','SETASIDE','REMOVEDFROMGAME'].includes(after.entity?.zone);
 if(!handSpells().verifyHandUse(action,e,p.use,q.use,before,after,frame=>retired&&closedPrimaryPlays.has(frame.frameId)))return 'unobserved';
 action.shopGoldenReceipt={sourceEntityId:e.sourceEntityId,sourceCardId:RSG_CARD,use:'confirmed',forms:results,
  shopResult:results.length?'observed-golden-offer':'unobserved',ownedBoardStatGain:0};
 return results.length?'confirmed':'unknown';
}

const randomShopGolden={CARD:RSG_CARD,binding:rsgBinding,buildCandidates:rsgBuildCandidates,validate:rsgValidate,capture:rsgCapture,verify:rsgVerify};

// ── Section 5: locked-discovery-receipt ─────────────────────────────────────
const LOCK_ID='BG34_330',LOCK_ENCHANT='TB_BaconShop_HP_068e3',LOCK_DBF=127288;

function lockedOfferTier(cardIds,cardFor){
 const cards=cardIds.map(id=>cardFor?.(id)),tier=cards[0]?.techLevel;
 const {battlegroundMinionDefinition}=require('./copy-eligibility');
 return Number.isInteger(tier)&&cards.every(card=>battlegroundMinionDefinition(card)&&card.techLevel===tier)?tier:null;
}

function lockedSelection(state,choice,outcome,cardFor){
 const scope=choice?.source===LOCK_ID&&ownedRecruitChoiceScope(state,choice),
  source=scope&&state.entities.get(scope.sourceEntityId),
  card=scope&&cardFor(LOCK_ID);
 if(!scope||source?.cardId!==LOCK_ID||source.tags.CONTROLLER!==scope.playerId||card?.dbfId!==LOCK_DBF
  ||choice.countMin!==1||choice.countMax!==1)return null;
 const {sourceEntityId,playerId}=scope,tier=lockedOfferTier(choice.cardIds||[],cardFor),
  stages=selectionStages(choice,sourceEntityId,scope.gameId,scope.turn,playerId),
  result={schema:'locked-minion-discovery-result/v1',sourceEntityId,sourceCardId:LOCK_ID,choiceId:choice.id,
   status:tier===null?'selection-unobserved':'choice-opened',selectionConfirmed:false,actualGainConfirmed:false,actorConfidence:outcome?.actorConfidence??'unknown'};
 const selectedId=stages.authIds[0];
 if(tier===null||!stages.offers||!stages.sent||!stages.authoritative||stages.authIds.length!==1
  ||stages.sentIds.length!==1||stages.sentIds[0]!==selectedId)return result;
 const selectedCardId=choice.cardIds?.[stages.optionIds.indexOf(selectedId)],
  selected=state.entities.get(selectedId),selectedDefinition=cardFor(selectedCardId);
 Object.assign(result,{status:'selection-observed',selectionConfirmed:true,selectedEntityId:selectedId,selectedCardId});
 if(selected?.cardId!==selectedCardId||selected.tags.CONTROLLER!==playerId||selected.tags.CARDTYPE!=='MINION'
  ||selected.tags.CREATOR!==sourceEntityId||selected.tags.CREATOR_DBID!==LOCK_DBF||selectedDefinition?.type!=='Minion')return result;
 const sourceFrame=(zone,type)=>zone.causes?.find(f=>f.type===type&&f.entityId===sourceEntityId
  &&f.cardId===LOCK_ID&&f.owner===playerId&&f.channel==='PowerTaskList');
 const retired=selected.zoneTransitions?.find(z=>z.cardId===selectedCardId&&z.channel==='PowerTaskList'
  &&z.from==='SETASIDE'&&z.to==='GRAVEYARD'&&z.line>choice.offerLine&&sourceFrame(z,'POWER'));
 if(!retired)return result;
 const power=sourceFrame(retired,'POWER'),play=sourceFrame(retired,'PLAY'),ledger=state.parser.lifeResourceLedger();
 if(!play||ledger.lost||ledger.frames.some(frame=>frame.frameId===power.frameId))return result;
 const moveInPower=(row,zone)=>row.zoneTransitions?.find(z=>z.cardId===row.cardId&&z.channel==='PowerTaskList'
  &&z.from==='SETASIDE'&&z.to===zone&&sourceFrame(z,'POWER')?.frameId===power.frameId);
 const fromSpell=row=>row.tags.CONTROLLER===playerId&&row.tags.CREATOR===sourceEntityId&&row.tags.CREATOR_DBID===LOCK_DBF;
 const arrivals=[...state.entities.values()].flatMap(row=>{
  if(row.cardId!==selectedCardId||row.tags.ZONE!=='HAND'||row.tags.CARDTYPE!=='MINION'||row.tags.TECH_LEVEL!==tier||!fromSpell(row)
   ||row.tags.COPIED_FROM_ENTITY_ID!==selectedId||row.tags.LITERALLY_UNPLAYABLE!==1
   ||!['COPIED_FROM_ENTITY_ID','LITERALLY_UNPLAYABLE'].every(tag=>current.currentTag(row,tag)))return [];
  const move=moveInPower(row,'HAND'),copy=row.tagSources?.COPIED_FROM_ENTITY_ID,
   lockTag=row.tagSources?.LITERALLY_UNPLAYABLE;
  if(!move||move.line<=retired.line||copy?.channel!=='PowerTaskList'||copy.line<=choice.offerLine||copy.line>move.line
   ||lockTag?.channel!=='PowerTaskList'||lockTag.line<=retired.line||lockTag.line>move.line)return [];
  const lock=require('../data/enchantment-state-rules').observedHandLock(row,state.enchantmentsOn(row.id),playerId),
   mark=state.entities.get(lock?.markerId);
  if(lock?.markerCardId!==LOCK_ENCHANT||lock.remaining!==1||!fromSpell(mark)
   ||!(moveInPower(mark,'PLAY')?.line<move.line)||!(mark.tagSources?.TAG_SCRIPT_DATA_NUM_1?.line<move.line))return [];
  return [{arrivalEntityId:row.id,arrivalZone:'HAND',arrivalLine:move.line,tier:row.tags.TECH_LEVEL,
   lockEnchantmentEntityId:mark.id,lockedTurns:1,offerRetiredLine:retired.line,
   sourcePlayFrameId:play.frameId,sourcePlayLine:play.line,sourcePowerFrameId:power.frameId}];
 });
 return arrivals.length===1?{...result,...arrivals[0],status:'locked-payout-observed',
  actualGainConfirmed:true,lockStatus:'locked',availableForDeployment:false}:result;
}

function lockedCapture(state,action,cardFor){
 return [...state.choiceHistory.values()].filter(choice=>choice.sourceEntityId===action.entityId&&choice.source===LOCK_ID)
  .map(choice=>lockedSelection(state,choice,null,cardFor)).filter(Boolean);
}

const lockedDiscoveryReceipt={ID:LOCK_ID,selection:lockedSelection,capture:lockedCapture,offerTier:lockedOfferTier};

// ── Section 6: random-board-buff ────────────────────────────────────────────
const cardsByProof=new WeakMap(),RBB_POWER='BG21_HERO_000p',
 RBB_STAT_KEYS=['ATK','HEALTH','DAMAGE','SILENCED','DORMANT','PREMIUM','CARDRACE','CARDTEXT','COST','TECH_LEVEL',...bonusKeywords,
  ...Array.from({length:6},(_,i)=>'TAG_SCRIPT_DATA_NUM_'+(i+1))];

function rbbRow(e,binding){const t=e.tags||{};return {id:idOf(e),cardId:e.cardId,owner:t.CONTROLLER,zone:t.ZONE,type:t.CARDTYPE,position:t.ZONE_POSITION??null,
 ...(binding?{tags:Object.fromEntries(RBB_STAT_KEYS.filter(k=>Object.hasOwn(t,k)).map(k=>[k,t[k]])),enchantments:structuredClone(e.enchantments||[])}
 :t.CARDTYPE==='MINION'?{attack:t.ATK,health:t.HEALTH,damage:t.DAMAGE??0,
  keywords:Object.fromEntries(bonusKeywords.map(k=>[k,!!t[k]]))}:{})};}

function rbbFrame(ctx,{binding=false,globalKeys=null}={}){
 const globals=_reqGlobalInfoState().select(ctx)||{};
 return {gold:ctx.gold,rows:['board','hand','shop',...(binding?['trinkets','heroPowers']:[])].flatMap(zone=>(ctx[zone]||[]).map(e=>rbbRow(e,binding))),
  globals:Object.fromEntries((globalKeys??Object.keys(globals)).map(k=>[k,globals[k]??null])),
  ...(binding?{bloodGemStats:ctx.bloodGemStats??null,deity:ctx.deity??null,typeModifiers:ctx.typeModifiers??null}:{})};
}

function rbbInspect(ctx,sourceId,cards){
 const source=ctx.heroPowers?.find(e=>idOf(e)===sourceId),t=source?.tags||{},context=runtime.stamp(ctx),
  option=source&&require('./hero-resource-plan').randomBoardBuffOption(source,ctx,cards),
  profile=source&&require('../data/effects').effectProfile(source.cardId,cards),
  cost=Object.hasOwn(t,'COST')?current.currentTag(source,'COST')?t.COST:null:profile?.resources?.gold;
 if(source?.cardId!==RBB_POWER||!context||!option||!current.visible(source,{types:['HERO_POWER'],zones:['PLAY']})
  ||source.used===true||t.EXHAUSTED===1||powerActivity.disabled(source)===true||ctx.flags?.randomBoardBuffUsed?.[sourceId]
  ||!integer(cost)||!integer(ctx.gold)||ctx.gold<cost||ctx.board.some(e=>!current.visible(e,{types:['MINION'],zones:['PLAY']})
    ||e.tags.CONTROLLER!==ctx.playerId||!integer(e.tags.ATK)||!integer(e.tags.HEALTH)))return null;
 const card=cards.getCard(source.cardId,false),f=catalog[source.cardId];
 if(card?.dbfId!==f.identity.dbfId||card.text!==f.printed.templateText
  ||t.CARDTEXT!=null&&!require('../data/guide-rule-text').exactVariants(card.text,t).includes(t.CARDTEXT))return null;
 const eligible=ctx.board.filter(e=>!e.tags.DORMANT&&!e.dormant).map(idOf);if(!eligible.length)return null;
 return {schema:'current-random-board-buff/v1',context,sourceEntityId:sourceId,sourceCardId:source.cardId,cost,
  attack:option.attack,health:option.health,count:Math.min(option.count,eligible.length),eligible,frame:rbbFrame(ctx,{binding:true})};
}

function countOrders(n,k){let total=1;for(let i=0;i<k;i++)total*=n-i;return total;}
function orderAt(ids,k,index){const remaining=[...ids],selected=[];
 for(let i=0;i<k;i++){const block=countOrders(remaining.length-1,k-i-1),j=Math.floor(index/block);index%=block;
  selected.push(remaining.splice(j,1)[0]);}return selected;}

function rbbApplyPrimary(draft,node,e,targets,cards){
 const source=node.heroPowers.find(p=>idOf(p)===e.sourceEntityId),result=_reqSdkEndTurn().project(draft,source,
  {cards,projectedOrder:true,primaryStatSequence:targets.map(targetId=>({targetId,targetZone:'BOARD',attack:e.attack,health:e.health}))});
 if(result.status!=='modeled')return false;
 draft.heroPowers=draft.heroPowers.map(p=>idOf(p)!==e.sourceEntityId?p:{...p,used:true,tags:{...p.tags,EXHAUSTED:1}});
 draft.flags={...draft.flags,randomBoardBuffUsed:{...draft.flags?.randomBoardBuffUsed,[e.sourceEntityId]:true}};
 draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.filter(r=>(r.attack||r.health)
  &&['board','hand','shop'].includes(r.zone)).map(r=>({sourceId:String(e.sourceEntityId),targetId:String(r.targetId),
   effectId:'hero-current-stats',phase:'recruit',lifetime:'permanent',cost:null,
   benefit:r.attack+r.health,uncertainty:'deterministic'}))];return true;
}

function rbbWorld(node,e,targets,cards){
 const r=require('./effect-transition').applyCandidateTransition(node,{action:{kind:'heroPower',entityId:e.sourceEntityId,cardId:e.sourceCardId},
  cost:e.cost,utility:0,terminal:false,apply:(draft,prior)=>rbbApplyPrimary(draft,prior,e,targets,cards)},
  {cards,strict:true});
 return r.status==='known'?{scope:'sampled-not-observed',state:r.nextState,
  unknown:['random-target-and-grant-order-prior-unverified','actual-random-recipients-require-observation']}:null;
}

function rbbClosed(node,e){
 if(!e||e.count!==e.eligible.length)return false;
 const known=require('./end-turn-trinket').STAT_LISTENERS,hooks=_reqSdkEndTurn().sdk().mappings;
 return ['board','hand','trinkets','heroPowers'].every(zone=>(node[zone]||[]).every(unit=>{
  if(unit.tags?.SILENCED||unit.tags?.DORMANT)return true;
  return [unit.cardId,...(unit.enchantments||[]).map(e=>e.cardId)]
   .every(cid=>!known.has(cid)&&typeof hooks[cid]?.onStatsChanged!=='function');
 }));
}

function rbbBuildCandidates({action,entity,ctx,brain,durationMs}){
 if(action.targets?.length||entity?.cardId!==RBB_POWER)return [];
 const cache=new WeakMap(),forecasts=new WeakMap(),get=n=>{if(!cache.has(n))cache.set(n,rbbInspect(n,idOf(entity),brain.cards));return cache.get(n);},initial=get(ctx);
 if(!initial)return [];
 const sample=(n,index)=>{
  const e=get(n);if(!e||!Number.isInteger(index)||index<0||index>=8)return null;
  if(!forecasts.has(n))forecasts.set(n,new Map());const found=forecasts.get(n);
  if(!found.has(index)){
   const total=countOrders(e.eligible.length,e.count),targets=orderAt(e.eligible,e.count,Math.floor((index+.5)*total/8));
   found.set(index,rbbWorld(n,e,targets,brain.cards));
  }
  return found.get(index);
 };
 if(!sample(ctx,0))return [];
 const bind=n=>{const e=get(n);return e&&e.cost===initial.cost?{...action,cardId:RBB_POWER,randomBoardBuffExpected:e,
  reason:`使用当前定罪：${e.count}个随机友方随从获得+${e.attack}/+${e.health}，实际到账后重算`}:null;};
 return [{action:bind(ctx),actionForState:bind,cost:initial.cost,utility:0,terminal:!rbbClosed(ctx,initial),durationMs,
  terminalForState:n=>!rbbClosed(n,get(n)),validate:n=>!!get(n),
  apply:(draft,node)=>{const e=get(node);return !e?false:!rbbClosed(node,e)||rbbApplyPrimary(draft,node,e,e.eligible,brain.cards);},
  chanceOutcomeFor:sample}];
}

const serviceFor=fn=>require('./automatic-gem-battlecry').forCardFunction(fn);

function rbbDeploymentCandidates({ctx,brain,candidates,durationMs}){
 const shared=require('./planning-state'),targets=shared.observedDeployments(ctx,candidates),source=ctx.heroPowers?.find(e=>e.cardId===RBB_POWER);
 if(!source||!targets.size||candidates.some(c=>c.action.randomBoardBuffExpected?.sourceEntityId===idOf(source))
  ||!require('./hero-resource-plan').randomBoardBuffOption(source,ctx,brain.cards,{allowEmpty:true}))return [];
 const profile=require('../data/effects').effectProfile(RBB_POWER,brain.cards),cost=Object.hasOwn(source.tags,'COST')
  ?current.currentTag(source,'COST')?source.tags.COST:null:profile?.resources?.gold;
 if(!integer(cost))return [];
 const action={kind:'heroPower',entityId:idOf(source),cardId:RBB_POWER,target:null,forecastOnly:true,
  reason:'先部署已观察到的随从，再按实际阵容比较定罪；每次回执后重算'};
 return [shared.afterDeploymentCandidate({ctx,targets:[...targets.values()],action,cost,durationMs,sampled:true,
  build:node=>rbbBuildCandidates({action,entity:source,ctx:node,brain,durationMs})[0]})];
}

function rbbValidateAction(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor),e=ctx&&rbbInspect(ctx,action.entityId,cards??serviceFor(cardFor));
 return !!e&&action.kind==='heroPower'&&action.cardId===RBB_POWER&&equal(e,action.randomBoardBuffExpected);
}

function rbbCapture(state,action,cardFor,cards=null){
 const ctx=runtime.fromState(state,cardFor),source=ctx?.heroPowers.find(p=>idOf(p)===action.entityId);
 const proof={context:ctx&&runtime.stamp(ctx),expected:ctx&&rbbInspect(ctx,action.entityId,cards??serviceFor(cardFor)),
  state:ctx&&require('./state-semantics').makeSearchState(ctx),watermark:state.parser?.ptlPowerLines,
  source:source?{id:idOf(source),cardId:source.cardId,owner:source.tags.CONTROLLER,zone:source.tags.ZONE,
   used:source.used===true||source.tags.EXHAUSTED===1,uses:source.tags.HEROPOWER_ACTIVATIONS_THIS_TURN??null}:null};
 cardsByProof.set(proof,cards??serviceFor(cardFor));return proof;
}

function rbbVerify(action,before,after,cards){
 const e=action.randomBoardBuffExpected,p=before?.randomBoardBuffProof,q=after?.randomBoardBuffProof;
 cards=cards??cardsByProof.get(p)??cardsByProof.get(q);if(!cards)return false;
 if(!e||!p?.state||!q?.state||!equal(p.expected,e)||!equal(e.context,p.context)||!equal(e.context,q.context)
  ||action.kind!=='heroPower'||action.entityId!==e.sourceEntityId||action.cardId!==e.sourceCardId
  ||!integer(p.watermark)||q.watermark<=p.watermark||q.source?.id!==e.sourceEntityId||q.source.cardId!==e.sourceCardId
  ||q.source.owner!==e.context.playerId||q.source.zone!=='PLAY'||q.state.gold!==p.state.gold-e.cost
  ||!(p.source.used===false&&q.source.used===true||integer(p.source.uses)&&q.source.uses===p.source.uses+1))return false;
 const possible=e.eligible.filter(target=>{const a=p.state.board.find(x=>idOf(x)===target),b=q.state.board.find(x=>idOf(x)===target);
  return a&&b&&a.cardId===b.cardId&&b.tags.ATK>=a.tags.ATK+e.attack&&b.tags.HEALTH>=a.tags.HEALTH+e.health;});
 if(possible.length<e.count)return false;
 const globalKeys=Object.keys(_reqGlobalInfoState().select(p.state)||{}),actual=rbbFrame(q.state,{globalKeys}),
  started=require('node:perf_hooks').performance.now();
 for(let index=0,total=countOrders(possible.length,e.count);index<total;index++){
  if(require('node:perf_hooks').performance.now()-started>50)return false;
  const result=rbbWorld(p.state,e,orderAt(possible,e.count,index),cards);
  if(result&&equal(rbbFrame(result.state,{globalKeys}),actual))return true;
 }
 return false;
}

const randomBoardBuff={POWER:RBB_POWER,inspect:rbbInspect,buildCandidates:rbbBuildCandidates,
 deploymentCandidates:rbbDeploymentCandidates,validateAction:rbbValidateAction,capture:rbbCapture,verify:rbbVerify};

module.exports={bubbleCrown,deepBlues,staffOfEnrichment,randomShopGolden,lockedDiscoveryReceipt,randomBoardBuff};
