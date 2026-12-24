'use strict';
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const {keyword:observedKeyword}=require('../data/observed-values');
const { RESILIENT_TAG } = require('../data/current-bonus-keywords');
const {checkForecastBudget}=require('./decision-budget');

// Current, source-bound deterministic end-turn stat primaries. This is the
// existing evaluator/combat forecast, never a mutation of observed entities.
const GAUNTLET = 'BG36_MagicItem_414';
const SULFURAS = 'TB_BaconShop_HP_087t';
const HERO_STAT_RULES = {
  [SULFURAS]: { dbf:64426, selector:'edges', pair:[8,8], sourceType:'HERO_POWER', publicationMarker:'TB_BaconShop_HP_087te' },
};
const STAT_RULES = {
  BG32_MagicItem_276: { dbf:121121, selector:'undead-global', pair:[2,0] },
  [GAUNTLET]: { dbf:134444, selector:'all', slots:[1,2], futureMultiplier:2 },
  BG30_MagicItem_984: { dbf:112005, selector:'shield', pair:[3,0] },
  BG30_MagicItem_984t: { dbf:115258, selector:'shield', pair:[7,0] },
  BG32_MagicItem_231: { dbf:120938, selector:'golden', slots:[1,2] },
  BG32_MagicItem_231t: { dbf:121035, selector:'golden', slots:[1,2] },
  BG32_MagicItem_890: { dbf:121115, selector:'left', slots:[1,2], amountDuration:'current-turn' },
  BG32_MagicItem_922: { dbf:120619, selector:'left', slots:[1,1] },
  BG32_MagicItem_954: { dbf:120868, selector:'left', pair:[4,3], perGolden:true },
  BG35_MagicItem_753: { dbf:131306, selector:'left-two', slots:[1,2] },
  BG36_MagicItem_302: { dbf:133342, selector:'all', slots:[1,2] },
  BG36_MagicItem_302t: { dbf:133343, selector:'all', slots:[1,2] },
};
const ALL_STAT_RULES = {...STAT_RULES,...HERO_STAT_RULES};
const EXTRA_END = 'BG32_MagicItem_367';
const QUEST_EXTRA_END = 'BG24_Reward_130';
// Dispatch only; the pinned SDK still owns all of these stat-gain effects.
const STAT_LISTENERS=new Set(['BG33_920','BG32_335','BG31_820','BG21_013','BG25_027','BG21_018',
  'TB_BaconShop_HERO_33_Buddy','BG34_Giant_064','BG34_Giant_317','BG34_111','BG35_814','TB_BaconShop_HERO_52_Buddy',
  'BG29_889','BG26_966','BG21_036','TB_BaconShop_HERO_39_Buddy','TB_BaconShop_HERO_29_Buddy'].flatMap(id=>[id,id+'_G']));
const STAT_QUESTS=new Set(['BG24_Quest_123','BG27_Quest_801']);
const DRAKKARI = {
  BG26_ICC_901: { dbfId: 101314, count: 2, text: '你的回合结束效果会触发两次。' },
  BG26_ICC_901_G: { dbfId: 101315, count: 3, text: '你的回合结束效果会触发三次。' },
};
const plain = text => typeof text === 'string' ? text.replace(/<[^>]*>/g, '').replace(/\s/g, '') : '';
const integer = n => Number.isSafeInteger(n) && n >= 0;
const idOf = e => e?.entityId ?? e?.id;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);
const inactive = e => e.tags?.SILENCED || e.tags?.DORMANT || e.silenced || e.dormant;
const hasStatQuest = snapshot => (snapshot.questEntities||[]).some(e=>STAT_QUESTS.has(e.cardId??e.CardId)&&!inactive(e));
const PREVIEW_KEYS = ['TAUNT', 'DIVINE_SHIELD', 'REBORN', 'WINDFURY', 'VENOMOUS', 'POISONOUS', 'STEALTH'];
const positiveId = id => Number.isSafeInteger(id) && id > 0;
const supportsStatSource = e => own(ALL_STAT_RULES,e?.cardId)
  &&e.tags?.CARDTYPE===(ALL_STAT_RULES[e.cardId].sourceType??'BATTLEGROUND_TRINKET');

function identity(e, owner, type, allowProjectedRecipient=false) {
  const id = idOf(e), t = e?.tags;
  return (Number.isSafeInteger(id)&&id>0||allowProjectedRecipient&&type==='MINION'&&require('./planning-state').isGeneratedProjection(e)&&!e.currentMergedFormOrigin&&!String(id).startsWith('triple:')) && t?.CONTROLLER === owner
    && t.ZONE === 'PLAY' && t.CARDTYPE === type && typeof e.cardId === 'string'
    && (!own(e, 'id') || e.id === id) && (!own(e, 'entityId') || e.entityId === id)
    && (!own(t, 'ENTITY_ID') || t.ENTITY_ID === id)
    && (!own(e, 'controller') || e.controller === owner)
    && (!own(e, 'zone') || e.zone === 'PLAY');
}

function counter(e, slot, allowZero = false) {
  const tag = `TAG_SCRIPT_DATA_NUM_${slot}`, field = `scriptDataNum${slot}`;
  if (own(e?.tags, tag) && own(e, field) && e.tags[tag] !== e[field]) return null;
  const n = own(e?.tags, tag) ? e.tags[tag] : e?.[field];
  return integer(n) && (allowZero || n > 0) ? n : null;
}

function statDefinition(cardId, card) {
  const rule=ALL_STAT_RULES[cardId], f=require('../data/card-catalog.json').records[cardId];
  if(rule?.sourceType==='HERO_POWER')return card?.id===cardId&&card.dbfId===rule.dbf&&card.set==='Battlegrounds'
    &&card.type==='Hero_power'&&plain(card.text)===plain(f?.printed.templateText)
    &&card.mechanics?.some(k=>k==='END_OF_TURN'||k==='END_OF_TURN_TRIGGER');
  return !!rule && card?.id===cardId && card.dbfId===rule.dbf && card.set==='Battlegrounds'
    && card.type==='Battleground_trinket' && plain(card.text)===plain(f?.printed.templateText)
    && [11,12].includes(f.printed.rawTags.SPELL_SCHOOL)
    && card.spellSchool===(f.printed.rawTags.SPELL_SCHOOL===11?'LESSER_TRINKET':'GREATER_TRINKET')
    && f.printed.scriptSlots.every((v,i)=>(card.scriptNums?.[i]??card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]??null)===v
      &&(card.tags?.['TAG_SCRIPT_DATA_NUM_'+(i+1)]==null||card.tags['TAG_SCRIPT_DATA_NUM_'+(i+1)]===v))
    // Some frozen client definitions (Golden Mallet) expose TRIGGER_VISUAL
    // without an END_OF_TURN tag. Exact identity + full rule owns the trigger.
    && (cardId!==GAUNTLET||card.mechanics?.some(k=>k==='END_OF_TURN'||k==='END_OF_TURN_TRIGGER'));
}

// Drakkari's strongest multiplier plus each observed additive "extra time".
// Reused by minion cycles too; the Label must not be visible only to Trinkets.
function endTurnRepeats(snapshot, cardFor) {
  const out={count:1,sources:[],unknown:[]},owner=snapshot.playerId;
  for(const e of snapshot.board||[]){
    const rule=DRAKKARI[e.cardId];if(!rule||inactive(e))continue;
    const c=cardFor(e.cardId);
    if(!identity(e,owner,'MINION',true)||c?.id!==e.cardId||c.dbfId!==rule.dbfId
      ||c.set!=='Battlegrounds'||c.type!=='Minion'||plain(c.text)!==rule.text
      ||e.tags?.PREMIUM!=null&&e.tags.PREMIUM!==(rule.count===3?1:0)
      ||e.tags?.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==rule.text){
      out.unknown.push('end-turn-trinket-repeat-source-unverified');continue;
    }
    out.count=Math.max(out.count,rule.count);
    out.sources.push({entityId:idOf(e),cardId:e.cardId,count:rule.count});
  }
  for(const e of snapshot.trinkets||[]){
    if(e.cardId!==EXTRA_END||inactive(e))continue;
    const c=cardFor(e.cardId);
    if(!identity(e,owner,'BATTLEGROUND_TRINKET')||e.tags.BACON_TRINKET!==1
      ||c?.id!==EXTRA_END||c.dbfId!==120873||c.set!=='Battlegrounds'||c.type!=='Battleground_trinket'
      ||plain(c.text)!=='你的回合结束效果额外触发一次。'
      ||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==plain(c.text)){
      out.unknown.push('end-turn-trinket-repeat-source-unverified');continue;
    }
    out.count++;out.sources.push({entityId:idOf(e),cardId:e.cardId,extra:1});
  }
  for(const e of snapshot.questRewardEntities||[]){
    if(e.cardId!==QUEST_EXTRA_END||inactive(e))continue;
    const c=cardFor(e.cardId),ending='你的回合结束效果额外触发一次。';
    if(!identity(e,owner,'BATTLEGROUND_QUEST_REWARD')
      ||!require('../data/current-visible-state').visible(e,{types:['BATTLEGROUND_QUEST_REWARD'],zones:['PLAY']})
      ||c?.id!==QUEST_EXTRA_END||c.dbfId!==90917||c.set!=='Battlegrounds'||String(c.type).toUpperCase()!=='BATTLEGROUND_QUEST_REWARD'
      ||plain(c.text)!=='获取{0}的一张复制。'+ending||[e.tags.CARDTEXT,e.cardText].some(text=>text!=null&&!plain(text).endsWith(ending))){
      out.unknown.push('end-turn-quest-repeat-source-unverified');continue;
    }
    out.count++;out.sources.push({entityId:idOf(e),cardId:e.cardId,extra:1});
  }
  return out;
}

// The same primary selector is used for an equipped source and an explicitly
// conditional new-acquisition choice; it creates no owned entity or input.
function statEvents(source,board,repeatCount,cardFor){
 const eligible=board.filter(e=>!e.tags?.DORMANT&&!e.dormant),
  gold=e=>e.tags?.PREMIUM===1||cardFor(e.cardId)?.premium===true,goldenCount=eligible.filter(gold).length;
 return eligible.flatMap((e,index)=>{
  if(!(source.selector==='all'||source.selector==='golden'&&gold(e)||source.selector==='shield'&&observedKeyword(e,'divineShield','DIVINE_SHIELD')
    ||source.selector==='bound-ids'&&source.recipientIds.includes(idOf(e))
    ||source.selector==='left'&&index===0||source.selector==='left-two'&&index<2
    ||source.selector==='edges'&&(index===0||index===eligible.length-1)))return [];
  const count=repeatCount*(source.perGolden?1+goldenCount:1);
  return [{sourceEntityId:source.entityId,sourceCardId:source.cardId,targetEntityId:idOf(e),
   attack:source.attack*count,health:source.health*count,repeatCount:count,futureMultiplier:source.futureMultiplier||1,
   ...(source.amountDuration?{amountDuration:source.amountDuration}:{}),
   phase:'end-of-turn',actualGainConfirmed:false}];
 });
}
function projectStatSources(snapshot,sources,repeatCount,{cards,cardFor,forecastBudget,random=null}){
 const draft={...require('./spell-runtime-context').stamp(snapshot),heroCardId:snapshot.heroCardId,playerId:snapshot.playerId,tier:snapshot.tier,
  rawHealth:snapshot.rawHealth,heroMaxHealth:snapshot.heroMaxHealth,armor:snapshot.armor,health:snapshot.health,
  board:structuredClone(snapshot.board),hand:structuredClone(snapshot.hand||[]),shop:structuredClone(snapshot.shop||[]),
  boardMax:snapshot.boardMax,handMax:snapshot.handMax,globalInfo:structuredClone(snapshot.globalInfo||{}),globalInfoKnown:snapshot.globalInfoKnown,
  undeadPlayerBonus:structuredClone(snapshot.undeadPlayerBonus??null),
  globalInfoKnownFields:structuredClone(snapshot.globalInfoKnownFields||[]),deity:structuredClone(snapshot.deity),
  typeModifiers:structuredClone(snapshot.typeModifiers),flags:structuredClone(snapshot.flags||{}),
  trinkets:structuredClone(snapshot.trinkets||[]),heroPowers:structuredClone(snapshot.heroPowers||[]),
  questEntities:structuredClone(snapshot.questEntities||[]),questRewardEntities:structuredClone(snapshot.questRewardEntities||[])};
 const events=[],unknown=[];
 if(sources.some(s=>s.selector==='undead-global')&&require('./undead-player-bonus').ready(draft.undeadPlayerBonus)){
  if(['gameId','turn','phase','playerId'].some(k=>draft.undeadPlayerBonus[k]!==snapshot[k]))
   return {status:'observation-boundary',reason:'end-turn-undead-aura-context-unbound'};
  draft.globalInfo.UndeadAttackBonus=draft.undeadPlayerBonus.attack;
  draft.globalInfoKnownFields=[...new Set([...draft.globalInfoKnownFields,'UndeadAttackBonus'])];
 }
 if(draft.board.some(e=>STAT_LISTENERS.has(e.cardId)&&draft.flags?.temporaryGoldenParameterGaps?.some(g=>g.entityId===idOf(e))))
  return {status:'observation-boundary',reason:'temporary-golden-normal-stat-listener-parameters-unobserved'};
 for(const source of sources){
  checkForecastBudget(forecastBudget,'end-turn.trinket-stat-source');
  const hits=statEvents(source,draft.board,repeatCount,cardFor),sequence=[];
  // Repeated applications retain their individual callback notifications.
  for(let repeat=0;repeat<Math.max(0,...hits.map(e=>e.repeatCount));repeat++)for(const hit of hits)
   if(repeat<hit.repeatCount&&(hit.attack||hit.health))sequence.push({targetZone:'BOARD',targetId:hit.targetEntityId,
    attack:hit.attack/hit.repeatCount,health:hit.health/hit.repeatCount});
  const undead=source.selector==='undead-global';
  if(!sequence.length&&!undead)continue;
  const r=require('./sdk-end-turn').project(draft,[...draft.trinkets,...draft.heroPowers,...draft.questRewardEntities].find(e=>idOf(e)===source.entityId),
   {cards,projectedOrder:true,random,...undead?{primaryUndeadAttack:{amount:source.attack,count:repeatCount}}:{primaryStatSequence:sequence}});
  if(r.status==='random-branch')return r;
  if(r.status!=='modeled')return {status:'observation-boundary',reason:r.reason||'end-turn-stat-callback-unmodeled'};
  if(undead){
   if(r.nativeGlobalGrowth.after.UndeadAttackBonus==null)unknown.push('undead-global-absolute-bonus-unobserved');
  }
  events.push(...r.events);
  unknown.push(...(r.unpriced||[]));
 }
 if(!draft.board.every(e=>[e.tags.ATK,e.tags.HEALTH].every(integer)))return {status:'observation-boundary',reason:'end-turn-stat-callback-stats-unobserved'};
 return {status:'modeled',draft,events,unknown};
}
// Fixed self additions commute with these fixed-recipient stat additions.
// Reuse the same native board cycle; other end-turn or stat-change hooks
// still need their actual ordering, not a chosen favorable composition.
function includeFixedGiftCycle(snapshot,out,{cards,cardFor,forecastBudget,onKnownEndTurn}){
 const siphon=require('./spell-siphon'),cycle=require('./end-turn-cycle'),
  active=e=>!inactive(e),all=[...(snapshot.board||[]),...(snapshot.hand||[]),...(snapshot.trinkets||[]),
   ...(snapshot.heroPowers||[]),...(snapshot.questEntities||[]),...(snapshot.questRewardEntities||[])],
  hooks=require('./sdk-end-turn').sdk(cards).mappings;
 if(!_reqSpellRuntimeContext().stamp(snapshot)||!out.projectedBoard
   ||out.unknown.some(r=>r!=='other-end-turn-callbacks-not-in-trinket-forecast')
   ||all.some(e=>active(e)&&typeof hooks[e.cardId]?.onStatsChanged==='function'))return false;
 const gifts=[];
 for(const e of snapshot.board||[]){
  if(!active(e)||own(DRAKKARI,e.cardId))continue;
  const c=cardFor(e.cardId),natural=typeof hooks[e.cardId]?.endOfTurn==='function'
   ||c?.mechanics?.some(k=>k==='END_OF_TURN'||k==='END_OF_TURN_TRIGGER')||/回合结束/.test(plain(c?.text));
  if(natural)return false;
  if(cycle.supportsEndTurnSource(e)||e.tags?.END_OF_TURN_TRIGGER){
   const gift=siphon.currentEndTurnStats(e,snapshot.playerId,cardFor);
   if(!gift)return false;gifts.push(gift);
  }
 }
 if(!gifts.length||out.omittedCallbacks.some(o=>!gifts.some(g=>g.sourceEntityId===o.entityId)))return false;
 const r=cycle.forecastEndTurnCycle({...snapshot,board:out.projectedBoard,hand:out.projectedHand??snapshot.hand,
  flags:out.projectedFlags??snapshot.flags,questEntities:out.projectedQuestEntities??snapshot.questEntities,
  questRewardEntities:out.projectedQuestRewardEntities??snapshot.questRewardEntities,
  globalInfo:out.projectedGlobalInfo??snapshot.globalInfo,globalInfoKnownFields:out.projectedGlobalInfoKnownFields??snapshot.globalInfoKnownFields,
  undeadPlayerBonus:out.projectedUndeadPlayerBonus??snapshot.undeadPlayerBonus},
  {cards,projectedOrder:true,forecastBudget});
 if(r.status!=='modeled')return false;
 if(!r.unpriced.length)onKnownEndTurn?.(r.nextState);
 out.projectedBoard=r.nextState.board;out.projectedHand=r.nextState.hand;
 out.projectedFlags={...snapshot.flags,...out.projectedFlags,...r.nextState.flags};
 out.projectedQuestEntities=r.nextState.questEntities;out.projectedQuestRewardEntities=r.nextState.questRewardEntities;
 out.projectedGlobalInfo=r.nextState.globalInfo;out.projectedGlobalInfoKnownFields=r.nextState.globalInfoKnownFields;
 out.projectedUndeadPlayerBonus=r.nextState.undeadPlayerBonus;
 out.projectedGoldCap=r.nextState.goldCap;
 out.callbackEvents=[...(out.callbackEvents||out.events),...r.events];
 out.includesBoardCycle=true;out.fixedGiftSources=gifts;
 out.callbackImplementation='fixed-SDK/ordered-modifyStats-and-fixed-self-gift-cycle';
 out.futureCallbacksReprojectionRequired=true;out.omittedCallbacks=[];
 out.unknown=out.unknown.filter(r=>r!=='other-end-turn-callbacks-not-in-trinket-forecast');
 out.conditionalOn=out.conditionalOn.filter(r=>r!=='current-recipients-and-repeat-sources-retained-through-other-callbacks');
 return true;
}
function forecastRetainedTrinket(snapshot,previous,{cards,cardFor=id=>cards.getCard(id,false),forecastBudget}={}){
 if(previous?.status!=='modeled')
  return {status:'observation-boundary',reason:'retained-trinket-current-prefix-not-modeled'};
 // A turn-local observed amount owns this turn's payout only. Keep its
 // already-retained stats, but wait for next turn's live amount before
 // predicting another grant; unrelated persistent sources still advance.
 const sources=previous.sources.filter(s=>s.amountDuration!=='current-turn')
  .map(s=>({...s,attack:s.attack*s.futureMultiplier,health:s.health*s.futureMultiplier}));
 if(sources.some(s=>![s.attack,s.health].every(integer)))return {status:'observation-boundary',reason:'future-trinket-stat-overflow'};
 const expired=require('./hero-current-stats').expireTurnEffects({...snapshot,flags:previous.projectedFlags??snapshot.flags,
  questEntities:previous.projectedQuestEntities??snapshot.questEntities,
  questRewardEntities:previous.projectedQuestRewardEntities??snapshot.questRewardEntities,
  globalInfo:previous.projectedGlobalInfo??snapshot.globalInfo,
  globalInfoKnownFields:previous.projectedGlobalInfoKnownFields??snapshot.globalInfoKnownFields,
  undeadPlayerBonus:previous.projectedUndeadPlayerBonus??snapshot.undeadPlayerBonus,
  board:previous.projectedBoard,hand:previous.projectedHand??snapshot.hand},{cards});
 if(expired.status!=='modeled')return {status:'observation-boundary',reason:expired.unknown.join(';')};
 const repeats=endTurnRepeats(expired.nextState,cardFor);if(repeats.unknown.length)return {status:'observation-boundary',reason:repeats.unknown.join(';')};
 const result=projectStatSources(expired.nextState,sources,repeats.count,{cards,cardFor,forecastBudget});
 if(result.status!=='modeled')return result;
 const events=sources.flatMap(s=>statEvents(s,expired.nextState.board,repeats.count,cardFor));
 const recipients=result.draft.board.flatMap(e=>{
  const prior=expired.nextState.board.find(p=>idOf(p)===idOf(e));
  if(!prior)return [];
  const attack=e.tags.ATK-prior.tags.ATK,health=e.tags.HEALTH-prior.tags.HEALTH;
  return attack||health?[{entityId:idOf(e),cardId:e.cardId,attack,health}]:[];
 });
 const out={...previous,sources,repeatCount:repeats.count,projectedBoard:result.draft.board,projectedHand:result.draft.hand,
  events,recipients,recipientScope:'complete-projected-board-delta-including-native-callbacks',
  ...(previous.projectedState?{projectedState:{...expired.nextState,...result.draft}}:{}),
  projectedFlags:result.draft.flags,baselineBoard:expired.nextState.board,
  projectedQuestEntities:result.draft.questEntities,projectedQuestRewardEntities:result.draft.questRewardEntities,
  projectedGlobalInfo:result.draft.globalInfo,projectedGlobalInfoKnownFields:result.draft.globalInfoKnownFields,
  projectedUndeadPlayerBonus:result.draft.undeadPlayerBonus,
  callbackImplementation:'fixed-SDK/ordered-modifyStats',temporaryGoldenExpired:expired.expired,
  callbackEvents:result.events,actualGainConfirmed:false,scope:'conditional-retained-current-trinket-callbacks'};
 if(previous.includesBoardCycle&&!includeFixedGiftCycle(expired.nextState,out,{cards,cardFor,forecastBudget}))
  return {status:'observation-boundary',reason:'retained-fixed-gift-cycle-no-longer-bound'};
 return out;
}
function forecastStatAcquisition(snapshot,choice,source,{cards,cardFor=id=>cards.getCard(id,false)}={}){
 cards=typeof cards?.getCard==='function'?cards:{getCard:cardFor};
 const id=idOf(choice),rule=STAT_RULES[source.cardId],boundary=reason=>({status:'observation-boundary',reason});
 if(!Number.isSafeInteger(id)||id<=0||!rule||!statDefinition(source.cardId,cardFor(source.cardId))
  ||!_reqSpellRuntimeContext().stamp(snapshot)
  ||rule.selector!=='undead-global'&&!snapshot.board?.some(e=>STAT_LISTENERS.has(e.cardId)&&!inactive(e))&&!hasStatQuest(snapshot))
  return boundary('offered-stat-callback-source-unbound');
 const before=forecastEndTurnTrinket(snapshot,{cards,cardFor});
 if(!['modeled','not-applicable'].includes(before.status))return boundary('owned-end-turn-prefix-unmodeled');
 if([...(snapshot.board||[]),...(snapshot.hand||[]),...(snapshot.trinkets||[])].some(e=>idOf(e)===id))
  return boundary('offered-stat-callback-identity-conflict');
 const repeats=endTurnRepeats(snapshot,cardFor);if(repeats.unknown.length)return boundary(repeats.unknown[0]);
 const actor={id,cardId:source.cardId,projectionOnly:true,hypotheticalAcquisition:true,
  tags:{CONTROLLER:snapshot.playerId,ZONE:'PLAY',CARDTYPE:'BATTLEGROUND_TRINKET',BACON_TRINKET:1}},
  r=projectStatSources({...snapshot,trinkets:[...(snapshot.trinkets||[]),actor]},
   [...before.sources,{...source,entityId:id}],repeats.count,{cards,cardFor});
 return r.status!=='modeled'?r:{status:'modeled-conditional-acquisition',beforeBoard:before.projectedBoard??snapshot.board,
  beforeHand:before.projectedHand??snapshot.hand,board:r.draft.board,hand:r.draft.hand,events:r.events,
  beforeFlags:before.projectedFlags??snapshot.flags,flags:r.draft.flags,
  beforeQuestEntities:before.projectedQuestEntities??snapshot.questEntities,questEntities:r.draft.questEntities,
  beforeQuestRewardEntities:before.projectedQuestRewardEntities??snapshot.questRewardEntities,questRewardEntities:r.draft.questRewardEntities,
  beforeGlobalInfo:before.projectedGlobalInfo??snapshot.globalInfo,
  beforeGlobalInfoKnownFields:before.projectedGlobalInfoKnownFields??snapshot.globalInfoKnownFields,
  beforeUndeadPlayerBonus:before.projectedUndeadPlayerBonus??snapshot.undeadPlayerBonus,
  unknown:r.unknown,globalInfo:r.draft.globalInfo,undeadPlayerBonus:r.draft.undeadPlayerBonus,
  globalInfoKnownFields:r.draft.globalInfoKnownFields,
  callbackImplementation:'fixed-SDK/ordered-modifyStats',actualGainConfirmed:false,executionAuthority:false};
}

// A single typed triple preview can receive this known buff. This does not
// relax live identity(), authorize a repeat source, or materialize a reward.
function triplePreviewRecipient(binder, snapshot, cardFor) {
  const expected = binder?.expected, owner = snapshot.playerId;
  if (!binder || Array.isArray(binder) || expected?.schemaVersion !== 1 || expected.stage !== 'acquisition'
    || expected.boundary !== 'triple-merge-and-reward-require-observation' || expected.playerId !== owner
    || typeof snapshot.heroCardId !== 'string' || !snapshot.heroCardId
    || !Array.isArray(expected.owned) || !Array.isArray(expected.goldenStats) || expected.goldenStats.length !== 2
    || !Array.isArray(binder.recipients) || binder.recipients.length !== 1) return null;
  const { copyEligibility, requiredCopies } = require('./copy-eligibility');
  if (expected.owned.length !== requiredCopies(snapshot,expected.source,cardFor) - 1) return null;
  const source = expected.source, normal = cardFor(source?.cardId), golden = cardFor(expected.goldenCardId);
  if (!source || !normal || normal.id !== source.cardId || normal.type !== 'Minion' || normal.set !== 'Battlegrounds'
    || !positiveId(normal.dbfId) || !golden || golden.id !== expected.goldenCardId
    || golden.type !== 'Minion' || golden.set !== 'Battlegrounds' || golden.premium !== true || !positiveId(golden.dbfId)
    || normal.battlegroundsPremiumDbfId !== golden.dbfId || golden.battlegroundsNormalDbfId !== normal.dbfId
    || ![normal.attack, normal.health, golden.attack, golden.health].every(integer)
    || normal.health <= 0 || golden.health <= 0 || !positiveId(source.controller)) return null;
  const generation=expected.generation;
  if(generation){
    const power=(snapshot.heroPowers||[]).find(e=>idOf(e)===generation.sourceEntityId&&e.cardId===generation.sourceCardId),
      rule=power&&cardFor(power.cardId),ids=expected.owned.map(e=>e.id).sort((a,b)=>a-b);
    if(generation.schema!=='find-third-copy/v1'||generation.sourceCardId!=='TB_BaconShop_HP_102'
      ||!positiveId(generation.sourceEntityId)||generation.owner!==owner||generation.heroCardId!==snapshot.heroCardId
      ||!Number.isInteger(generation.wishesBefore)||generation.wishesBefore<1||generation.wishesBefore>3
      ||generation.wishesAfter!==generation.wishesBefore-1||rule?.dbfId!==64486||rule.type!=='Hero_power'
      ||power.tags?.CONTROLLER!==owner||power.tags.ZONE!=='PLAY'||power.tags.CARDTYPE!=='HERO_POWER'
      ||counter(power,1)!==generation.wishesBefore
      ||!generation.eligiblePairs?.some(p=>p.cardId===normal.id&&JSON.stringify(p.entityIds)===JSON.stringify(ids))
      ||source.id!==`generated-third:${generation.sourceEntityId}:${normal.id}`||source.controller!==owner||source.zone!=='HAND'
      ||source.attack!==normal.attack||source.health!==normal.health
      ||!PREVIEW_KEYS.every(k=>source.keywords?.[k]===!!normal.mechanics?.includes(k)))return null;
  }else if(source.controller===owner||source.zone!=='PLAY')return null;
  const prefix = [source, ...expected.owned];
  if (new Set(prefix.map(s => s?.id)).size !== prefix.length || prefix.some(s => !s || !(generation&&s===source||positiveId(s.id))
    || s.cardId !== normal.id || !copyEligibility(s, cardFor).eligible
    || ![s.attack, s.health].every(integer) || s.attack < normal.attack || s.health < normal.health
    || !PREVIEW_KEYS.every(k => typeof s.keywords?.[k] === 'boolean'))
    || expected.owned.some(s => s.controller !== owner || !['PLAY', 'HAND'].includes(s.zone))) return null;
  if (!expected.goldenStats.every(integer)
    || expected.goldenStats[0] !== golden.attack + prefix.reduce((sum, s) => sum + s.attack - normal.attack, 0)
    || expected.goldenStats[1] !== golden.health + prefix.reduce((sum, s) => sum + s.health - normal.health, 0)
    || !PREVIEW_KEYS.every(k => typeof expected.keywords?.[k] === 'boolean'
      && expected.keywords[k] === (!!golden.mechanics?.includes(k) || prefix.some(s => s.keywords[k])))) return null;
  const id = `triple:${source.id}:${golden.id}`;
  if (binder.goldenId !== id || snapshot.board.filter(e => idOf(e) === id).length !== 1) return null;
  const position = snapshot.board.findIndex(e => idOf(e) === id) + 1;
  const race = golden.race || golden.races?.[0];
  const allowedTags = new Set(['CARDTYPE', 'CONTROLLER', 'ZONE', 'PREMIUM', 'DAMAGE', 'SILENCED', 'DORMANT', 'ATK', 'HEALTH',
    'ZONE_POSITION', ...PREVIEW_KEYS, RESILIENT_TAG, 'TAG_SCRIPT_DATA_NUM_1', 'TAG_SCRIPT_DATA_NUM_2', 'TAG_SCRIPT_DATA_NUM_3',
    'TAG_SCRIPT_DATA_NUM_4', 'TAG_SCRIPT_DATA_NUM_5', 'TAG_SCRIPT_DATA_NUM_6',
    ...(Number.isInteger(golden.techLevel) ? ['TECH_LEVEL'] : []), ...(race ? ['CARDRACE'] : [])]);
  const consumed = new Set(prefix.map(s => s.id));
  if ([...snapshot.board, ...(snapshot.hand || []), ...(snapshot.shop || []), ...(snapshot.trinkets || [])]
    .some(e => consumed.has(idOf(e)))) return null;
  const matches = e => {
    const t = e?.tags;
    return e?.id === id && idOf(e) === id && e.projectionOnly === true && e.cardId === golden.id
      && (!own(e, 'entityId') || e.entityId === id) && (!own(t, 'ENTITY_ID') || t.ENTITY_ID === id)
      && (!own(e, 'controller') || e.controller === owner) && (!own(e, 'zone') || e.zone === 'PLAY')
      && t?.CONTROLLER === owner && t.CARDTYPE === 'MINION' && t.ZONE === 'PLAY' && t.PREMIUM === 1
      && t.ATK === expected.goldenStats[0] && t.HEALTH === expected.goldenStats[1] && t.DAMAGE === 0 && !inactive(e)
      && t.ZONE_POSITION === position && Object.keys(t).every(k => allowedTags.has(k))
      && [1, 2, 3, 4, 5, 6].every(n => !own(t, 'TAG_SCRIPT_DATA_NUM_' + n) || Number.isSafeInteger(t['TAG_SCRIPT_DATA_NUM_' + n]))
      && (!Number.isInteger(golden.techLevel) || t.TECH_LEVEL === golden.techLevel)
      && (!race || t.CARDRACE == null || t.CARDRACE === race)
      && PREVIEW_KEYS.every(k => t[k] === (expected.keywords[k] ? 1 : 0))
      && (!own(t, RESILIENT_TAG) || t[RESILIENT_TAG] === (expected.keywords[RESILIENT_TAG] ? 1 : 0));
  };
  const boardRecipient = snapshot.board.find(e => idOf(e) === id);
  return matches(binder.recipients[0]) && matches(boardRecipient)
    && require('node:util').isDeepStrictEqual(boardRecipient.tags, binder.recipients[0].tags) ? id : null;
}

function forecastEndTurnTrinket(snapshot = {}, options = {}) {
  checkForecastBudget(options.forecastBudget,'end-turn.trinket');
  const cardFor = options.cardFor || (id => options.cards?.getCard?.(id, false));
  const out = {
    status: 'not-applicable', scope: 'current-weighted-gauntlet-only', horizon: 'next-combat',
    amountBasis: 'current-observed-counters', futureDoublingProjected: false,
    actualGainConfirmed: false, recruitStateChanged: false, executionAuthority: false,
    repeatCount: 1, repeatSources: [], sources: [], recipients: [], events: [],
    omittedCallbacks: [], unknown: [], conditionalOn: [], projectedBoard: null,
  };
  const trinkets = Array.isArray(snapshot.trinkets) ? snapshot.trinkets : [];
  const singleSource=options.observedTriggerSourceId;
  const statSources = [...trinkets,...(snapshot.heroPowers||[])].filter(e => own(ALL_STAT_RULES,e?.cardId)
    &&(singleSource==null||idOf(e)===singleSource));
  if (!statSources.length) return out;
  if(statSources.some(e=>e.cardId!==GAUNTLET))out.scope='current-deterministic-trinket-stat-primaries';
  if(statSources.some(e=>e.cardId===SULFURAS))out.scope='current-deterministic-hero-and-trinket-stat-primaries';
  if(singleSource!=null)out.scope='one-observed-end-turn-stat-trigger';
  const stop = reason => {
    out.status = 'observation-boundary'; out.unknown.push(reason);
    return out;
  };
  const owner = snapshot.playerId, board = snapshot.board;
  if (!Number.isSafeInteger(owner) || owner <= 0 || !Array.isArray(board) || board.length > 7)
    return stop('end-turn-trinket-owner-or-board-unobserved');
  if (board.some(e => !e || typeof e !== 'object'))
    return stop('end-turn-trinket-recipient-identity-unverified');
  const all = [...board, ...trinkets, ...(snapshot.heroPowers || []),
    ...(snapshot.questEntities || []), ...(snapshot.questRewardEntities || [])];
  const ids = [...board, ...trinkets].map(idOf);
  if (new Set(ids).size !== ids.length) return stop('end-turn-trinket-duplicate-identity');

  for (const e of statSources) {
    const c = cardFor(e.cardId), t = e.tags || {}, rule=ALL_STAT_RULES[e.cardId],
      frozen=require('../data/card-catalog.json').records[e.cardId],school=frozen.printed.rawTags.SPELL_SCHOOL,
      sourceType=rule.sourceType??'BATTLEGROUND_TRINKET';
    if (!identity(e, owner, sourceType) || e.projectionOnly === true || sourceType==='BATTLEGROUND_TRINKET'&&t.BACON_TRINKET !== 1 || inactive(e)
      || !statDefinition(e.cardId,c)
      || t.SPELL_SCHOOL != null && ![school,school===11?'LESSER_TRINKET':'GREATER_TRINKET'].includes(t.SPELL_SCHOOL))
      return stop('end-turn-trinket-rule-or-identity-unverified');
    // The fixed text alone does not establish whether coincident endpoints
    // receive one or two grants. Keep that case open until an actual receipt.
    if(rule.selector==='edges'&&board.filter(e=>!e.tags?.DORMANT&&!e.dormant).length===1)
      return stop('sulfuras-single-recipient-overlap-unverified');
    const [attack,health]=rule.pair||rule.slots.map(n=>counter(e,n,e.cardId!==GAUNTLET));
    if (attack == null || health == null) return stop('end-turn-trinket-current-counters-unobserved');
    const rendered=String(c.text).replace(/\{(\d+)\}/g,(_,n)=>String(counter(e,Number(n)+1,true)));
    if(t.CARDTEXT!=null&&![plain(c.text),plain(rendered)].includes(plain(t.CARDTEXT)))
      return stop('end-turn-trinket-rule-or-identity-unverified');
    out.sources.push({ entityId: idOf(e), cardId: e.cardId, controller: owner, attack, health,
      selector:rule.selector,perGolden:!!rule.perGolden,futureMultiplier:rule.futureMultiplier||1,
      ...(rule.amountDuration?{amountDuration:rule.amountDuration}:{}),
      evidence: 'live-owned-entity-and-exact-card-rule' });
  }

  const previewIds=new Set();
  if (options.forecastRecipients != null) {
    const binders=options.forecastRecipients.projections??[options.forecastRecipients],consumed=new Set();
    if(!Array.isArray(binders)||!binders.length||binders.length>7)return stop('end-turn-trinket-forecast-recipient-unverified');
    for(const binder of binders){const previewId=triplePreviewRecipient(binder,snapshot,cardFor),
      originals=[binder?.expected?.source,...(binder?.expected?.owned||[])].map(s=>s?.id);
      if(!previewId||previewIds.has(previewId)||originals.some(id=>consumed.has(id)))return stop('end-turn-trinket-forecast-recipient-unverified');
      originals.forEach(id=>consumed.add(id));previewIds.add(previewId);
    }
    out.unknown.push('triple-forecast-recipient-not-yet-observed');
    out.conditionalOn.push('typed-triple-merge-and-golden-deployment-before-next-end');
  }

  // A closed client TRIGGER block is one primary. Drakkari/extra triggers
  // publish their own sibling blocks and must not multiply this one again.
  const repeats=singleSource!=null?{count:1,sources:[],unknown:[]}:endTurnRepeats(snapshot,cardFor);
  out.repeatCount=repeats.count;out.repeatSources=repeats.sources;out.unknown.push(...repeats.unknown);

  const economy=require('./economy-investment');
  if(singleSource==null)for (const e of all) {
    if (!e || inactive(e) || own(ALL_STAT_RULES,e.cardId) || e.cardId===EXTRA_END || e.cardId===QUEST_EXTRA_END || own(DRAKKARI, e.cardId)) continue;
    if(e.cardId===economy.GOBLIN_WALLET)continue; // Independent of stat receivers and ordering.
    const c = cardFor(e.cardId), text = plain(e.tags?.CARDTEXT ?? c?.text);
    if (!c || e.tags?.CARDTYPE==='MINION'&&require('./end-turn-cycle').supportsEndTurnSource(e)
      || c.mechanics?.some(k=>k==='END_OF_TURN'||k==='END_OF_TURN_TRIGGER') || e.tags?.END_OF_TURN_TRIGGER
      || /回合结束/.test(text)) {
      out.omittedCallbacks.push({ entityId: idOf(e) ?? null, cardId: e.cardId ?? null });
    }
  }
  if (out.omittedCallbacks.length) {
    out.unknown.push('other-end-turn-callbacks-not-in-trinket-forecast');
    out.conditionalOn.push('current-recipients-and-repeat-sources-retained-through-other-callbacks');
  }
  const projected = [],pendingEvents=out.sources.flatMap(s=>statEvents(s,board,out.repeatCount,cardFor)),pendingRecipients=[];
  // The caller's array is the staged physical order (including a proposed
  // insertion). ZONE_POSITION can still belong to the observed root state.
  for (const e of board) {
    const t = e.tags || {}, c = cardFor(e.cardId), damage = t.DAMAGE ?? 0;
    if ((!identity(e, owner, 'MINION',true) && !previewIds.has(idOf(e)))
      || c?.id !== e.cardId || c.set !== 'Battlegrounds' || c.type !== 'Minion')
      return stop('end-turn-trinket-recipient-identity-unverified');
    // Dormant bodies are outside the current recipient set. Silence does not
    // prevent an ordinary recipient from receiving the trinket's stat buff.
    if (t.DORMANT || e.dormant) { projected.push(structuredClone(e)); continue; }
    let attack=0,health=0;
    for(const event of pendingEvents.filter(event=>event.targetEntityId===idOf(e))){
      attack+=event.attack;health+=event.health;
      if(previewIds.has(idOf(e)))Object.assign(event,{projectionOnly:true,basis:'conditional-triple-golden-preview'});
    }
    if (![t.ATK, t.HEALTH, damage, t.ATK + attack, t.HEALTH + health].every(integer)
      || t.HEALTH <= damage) return stop('end-turn-trinket-recipient-stats-unobserved');
    projected.push({ ...structuredClone(e), projectionOnly: true,
      tags: { ...t, ATK: t.ATK + attack, HEALTH: t.HEALTH + health } });
    if(attack||health)pendingRecipients.push({entityId:idOf(e),cardId:e.cardId,attack,health,
      ...(previewIds.has(idOf(e))?{projectionOnly:true,basis:'conditional-triple-golden-preview'}:{})});
  }
  // Publish only an entirely validated recipient set; a failed row must not
  // leak a partial gain into the evaluator.
  out.projectedBoard = projected;
  if(singleSource!=null)out.projectedState={...snapshot,board:projected};
  out.recipients=pendingRecipients;out.events=pendingEvents;
  if(out.sources.some(s=>s.selector==='undead-global')||board.some(e=>STAT_LISTENERS.has(e.cardId)&&!inactive(e))||hasStatQuest(snapshot)){
    const cards=typeof options.cards?.getCard==='function'?options.cards:{getCard:cardFor},stamp=_reqSpellRuntimeContext().stamp(snapshot);
    if(previewIds.size||!stamp){
      out.unknown.push('end-turn-stat-callback-current-source-context-unobserved');
    }else{
      const result=projectStatSources(snapshot,out.sources,out.repeatCount,{cards,cardFor,forecastBudget:options.forecastBudget});
      if(result.status==='modeled'){
        out.projectedBoard=result.draft.board.map(e=>({...e,projectionOnly:true}));out.projectedHand=result.draft.hand;
        out.projectedFlags=result.draft.flags;
        out.projectedQuestEntities=result.draft.questEntities;out.projectedQuestRewardEntities=result.draft.questRewardEntities;
        out.projectedGlobalInfo=result.draft.globalInfo;out.projectedGlobalInfoKnownFields=result.draft.globalInfoKnownFields;
        out.projectedUndeadPlayerBonus=result.draft.undeadPlayerBonus;
        if(out.sources.some(s=>s.selector==='undead-global')){
          out.recipients=out.projectedBoard.flatMap(e=>{
            const prior=board.find(p=>idOf(p)===idOf(e)),attack=e.tags.ATK-prior.tags.ATK,health=e.tags.HEALTH-prior.tags.HEALTH;
            return attack||health?[{entityId:idOf(e),cardId:e.cardId,attack,health}]:[];
          });
          out.recipientScope='complete-projected-board-delta-including-native-callbacks';
        }
        out.unknown.push(...result.unknown);
        if(singleSource!=null)out.projectedState={...snapshot,...result.draft,board:out.projectedBoard};
        out.callbackEvents=result.events;out.callbackImplementation='fixed-SDK/ordered-modifyStats';
        out.futureCallbacksReprojectionRequired=true;
      }else out.unknown.push(result.reason);
    }
  }
  if(out.omittedCallbacks.length&&!previewIds.size)
    includeFixedGiftCycle(snapshot,out,{cards:typeof options.cards?.getCard==='function'?options.cards:{getCard:cardFor},
      cardFor,forecastBudget:options.forecastBudget,onKnownEndTurn:options.onKnownEndTurn});
  if(singleSource==null&&!out.includesBoardCycle){
    const state={...snapshot},wallet=economy.projectEndTurnWallets(state,{getCard:cardFor},{repeats:out.repeatCount});
    if(wallet.events.length){
      out.projectedGoldCap=state.goldCap;
      out.callbackEvents=[...(out.callbackEvents??out.events),...wallet.events];
    }
    if(wallet.unknown.length)out.unpriced=[...(out.unpriced||[]),...wallet.unknown];
  }
  out.status = out.unknown.length ? 'partial' : 'modeled';
  out.conditionalOn.push(singleSource==null?'next-end-of-turn-reached-with-current-observed-amount'
    :'one-actual-source-window; repeated-sibling-blocks-observed-separately');
  return out;
}

// Golden Mallet's printed pair is the increment for ONE physical golden
// minion play. The current observed pair remains the end-turn amount.
// Gilding/summoning does not trigger it; a triple deployment preview is only
// a conditional valuation of that later physical play, never input authority.
function inspectGoldenPlay(snapshot, played, {cards, projected=false}={}) {
  const none={status:'not-applicable',sources:[]};
  if(!played||played.tags?.CARDTYPE!=='MINION'
    ||require('./copy-eligibility').copyEligibility(played,cards).golden!==true)return none;
  const sources=(snapshot.trinkets||[]).filter(e=>['BG36_MagicItem_302','BG36_MagicItem_302t'].includes(e.cardId)&&!inactive(e));
  if(!sources.length)return none;
  const unknown=()=>({status:'observation_boundary',sources:[],reason:'GOLDEN_PLAY_TRINKET_CURRENT_COUNTERS_UNVERIFIED'});
  if(played.tags.CONTROLLER!==snapshot.playerId||played.tags.ZONE!=='HAND'
    ||!(positiveId(idOf(played))||projected&&played.projectionOnly===true))return unknown();
  const out=[];
  for(const e of sources){
    const c=cards?.getCard?.(e.cardId,false),before=[counter(e,1,true),counter(e,2,true)],
      increment=[c?.tags?.TAG_SCRIPT_DATA_NUM_1,c?.tags?.TAG_SCRIPT_DATA_NUM_2];
    if(!identity(e,snapshot.playerId,'BATTLEGROUND_TRINKET')||e.tags.BACON_TRINKET!==1
      ||!statDefinition(e.cardId,c)||!before.every(integer)||!increment.every(n=>integer(n)&&n>0)
      ||e.tags.CARDTEXT!=null&&plain(e.tags.CARDTEXT)!==plain(c.text)
      ||[1,2].some(n=>!require('../data/current-visible-state').currentTag(e,'TAG_SCRIPT_DATA_NUM_'+n)))return unknown();
    const after=before.map((n,i)=>n+increment[i]);if(!after.every(integer))return unknown();
    out.push({family:'golden-play-trinket',entityId:idOf(e),cardId:e.cardId,controller:snapshot.playerId,before,increment,after});
  }
  return {status:'known',sources:out};
}
function applyGoldenPlay(draft,sources){
  for(const p of sources){const e=(draft.trinkets||[]).find(e=>idOf(e)===p.entityId);
    if(!e||e.cardId!==p.cardId||e.tags?.CONTROLLER!==p.controller||e.tags.ZONE!=='PLAY'
      ||[1,2].some(n=>counter(e,n,true)!==p.before[n-1]))return false;}
  if(sources.length)draft.trinkets=draft.trinkets.map(e=>{const p=sources.find(p=>p.entityId===idOf(e));
    return !p?e:{...e,scriptDataNum1:p.after[0],scriptDataNum2:p.after[1],
      tags:{...e.tags,TAG_SCRIPT_DATA_NUM_1:p.after[0],TAG_SCRIPT_DATA_NUM_2:p.after[1]}};});
  return true;
}
module.exports = { forecastEndTurnTrinket,endTurnRepeats,endTurnRepeatRule:cardId=>DRAKKARI[cardId]??null,QUEST_EXTRA_END,STAT_RULES,STAT_LISTENERS,statDefinition,statEvents,projectStatSources,supportsStatSource,forecastRetainedTrinket,forecastStatAcquisition,
  statPublicationMarker:cardId=>ALL_STAT_RULES[cardId]?.publicationMarker,
  inspectGoldenPlay,applyGoldenPlay };
