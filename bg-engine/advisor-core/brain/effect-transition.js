'use strict';
const _reqNativeRecruitCast = () => require('./native-recruit-cast');
const { SEASON_15_BUILD } = require('../data/season-card-data');
const _reqAutomaticTriggerModel = () => require('./automatic-trigger-model');
const _reqBoardEntry = () => require('./board-entry');
const _reqStatAttachmentReceipt = () => require('./stat-attachment-receipt');
const _reqDataCurrentSpellcraft = () => require('../data/current-spellcraft');
const _reqTavernSpellPrimary = () => require('./tavern-spell-primary');
const _reqGlobalInfoState = () => require('./global-info-state');
const _reqSdkEndTurn = () => require('./sdk-end-turn');
const _reqTribalPrimarySpells = () => require('./tribal-primary-spells');
const _reqFourFriendlySpell = () => require('./four-friendly-spell');
const _reqEconomyInvestment = () => require('./economy-investment');
const _reqHealthPurchase = () => require('./health-purchase');
const _reqHandKeywordPrimary = () => require('./hand-keyword-primary');
const _reqLifePayment = () => require('./life-payment');
const _reqHeroResourcePlan = () => require('./hero-resource-plan');
const _reqHeroTriggerOpportunity = () => require('./hero-trigger-opportunity');
const _modUtil = require('node:util');
const _reqResourcePaymentJoin = () => require('./resource-payment-join');
const _reqSpellTriggerSource = () => require('./spell-trigger-source');
const _reqHandGemStrength = () => require('./hand-gem-strength');
const _reqRefreshQuote = () => require('./refresh-quote');
const _reqDeitySpellSource = () => require('./deity-spell-source');
const _reqQuestGrowthModels = () => require('./quest-growth-models');
const _reqPlayedDragonGrowth = () => require('./played-dragon-growth');
const _reqTavernSteal = () => require('./tavern-steal');
const _reqWeaverPlayGrowth = () => require('./weaver-play-growth');

const finiteStat = value => Number.isFinite(value) && value >= 0;
const spellTriggerMod = _reqSpellTriggerSource();
const { spellTriggerSource, hooktailGrowth } = spellTriggerMod;
const { mindflayerStats, terrorStats, deityReady } = require('./deity-state');
let _tcp,_prg,_gsg,_etsg,_fsc,_gi,_ss,_sts,_hkp,_sdk,_hgs;
const tcpMod=()=>_tcp??(_tcp=require('./tavern-cast-parameters'));
const prgMod=()=>_prg??(_prg=require('./played-resource-growth'));
const gsgMod=()=>_gsg??(_gsg=require('./guide-spell-growth'));
const etsgMod=()=>_etsg??(_etsg=require('./each-type-spell-growth'));
const fscMod=()=>_fsc??(_fsc=require('./felboar-spell-counter'));
const giMod=()=>_gi??(_gi=_reqGlobalInfoState());
const ssMod=()=>_ss??(_ss=require('./spell-siphon'));
const stsMod=()=>_sts??(_sts=require('./stat-assignment-primary'));
const hkpMod=()=>_hkp??(_hkp=_reqHandKeywordPrimary());
const sdkMod=()=>_sdk??(_sdk=_reqSdkEndTurn());
const hgsMod=()=>_hgs??(_hgs=_reqHandGemStrength());

function forecastTargetedSpell(draft, effect, targetId,cardFor=()=>null,spell=null,{cards=null,conditionalGeneratedSource=false}={}) {
  if(effect?.kind==='native-held-blood-gem')return hgsMod().project(draft,effect,targetId,spell,cardFor,
    {cards,random:effect.heldGemRandom??draft.heldGemRandom});
  if(effect?.kind==='set-armor')return targetId==null?require('./armor-set').project(draft,effect,spell,cardFor)
    :{status:'invalid',reasons:['armor-set-has-no-target']};
  if(effect?.kind==='recruit-death-spell-native')return require('./butchering').forecastNative(draft,effect,targetId,spell,cardFor,cards);
  if(effect?.nativeTavernStats)return _reqTavernSpellPrimary().projectNative(draft,effect,targetId,spell,cardFor,cards);
  if(effect?.conditionalKeyword)return _reqDataCurrentSpellcraft().projectConditional(draft,effect,targetId,spell,cardFor,{cards});
  if(effect?.nativeKeywordPrimary){
    const result=_reqHandKeywordPrimary().projectNative(draft,effect,targetId,spell,cardFor,
      {cards,stats:effect.attack!==0||effect.health!==0});
    if(cardFor(spell?.cardId)?.spellSchool==='SPELLCRAFT'&&result.nextState){
      const target=[...draft.board||[],...draft.shop||[]].find(e=>(e.id??e.entityId)===targetId),
        life=_reqDataCurrentSpellcraft().statLifetime(draft,spell,target,cardFor);
      _reqDataCurrentSpellcraft().applyLifetime(result.nextState,life,{targetId,spell,markStats:false});
    }
    return result;
  }
  if(effect?.kind==='schedule-gold')return targetId==null?require('./deferred-gold-primary').projectSpell(draft,effect,spell,cardFor,{conditionalGeneratedSource})
    :{status:'invalid',reasons:['deferred-gold-has-no-target']};
  if(effect?.kind==='increase-gold-cap')return targetId==null?_reqEconomyInvestment().projectGoldCapSpell(draft,effect,spell,cardFor)
    :{status:'invalid',reasons:['gold-cap-spell-has-no-target']};
  if(effect?.kind==='stats-deity')return targetId==null
    ?require('./deity-state').forecastPrimary(draft,effect.deityPrimarySource,cardFor,cards)
    :{status:'invalid',reasons:['deity-primary-has-no-minion-target']};
  if(effect?.kind==='stat-assignment')return effect.statAssignmentSource
    ?require('./stat-assignment-primary').project(draft,effect.statAssignmentSource,targetId,cardFor,cards)
    :{status:'observation-boundary',reasons:['stat-assignment-current-source-unbound']};
  // Internal probe for a separately bound terminal hand effect. It predicts
  // cast callbacks only; it cannot stand in for discover/refresh settlement.
  if(effect?.kind==='cast-callbacks-only')return {status:'deterministic',nextState:{...draft},events:[],forecastScope:'cast-callbacks-only'};
  if(effect?.kind==='gain-free-refresh'){
    const nextState={...draft},grant=targetId==null&&_reqRefreshQuote().grantFree(nextState,effect.amount);
    return grant?{status:'deterministic',nextState,events:[{kind:'free-refresh',...grant}]}:
      {status:'observation-boundary',reasons:['free-refresh-current-counter-unobserved']};
  }
  if(effect?.kind==='current-shop-stats')return require('./visible-shop-fruit').project(draft,effect,spell,cardFor,{cards});
  if(effect?.kind==='persistent-all-shop-stats')return require('./spell-specialists').staffOfEnrichment.project(draft,effect,spell,cardFor,{cards});
  if(effect?.kind==='persistent-shop-race-stats')return require('./eonar-native').apply(draft,effect,{spell,cardFor,cards});
  if(effect?.acquisitionSelection?.status==='bound')return {status:'deterministic',nextState:{...draft},events:[]};
  if(effect?.kind==='tribal-current-stats')return _reqTribalPrimarySpells().apply(draft,effect,{spell,cardFor,cards});
  if(effect?.kind==='tribe-current-minions-stats')return require('./nature-blessing-native').apply(draft,effect,{spell,cardFor,cards});
  if(effect?.kind==='stats-four-friendly')return _reqFourFriendlySpell().apply(draft,effect,{spell,cardFor,cards});
  // 无目标的自获金币（酒馆币一类的"获得1枚铸币"）。金币是资源轴，不改场面；
  // 金币读数未知时留 observation boundary，不用 0 顶替。
  if(effect?.kind==='gain-gold'){
    if(!Number.isSafeInteger(effect.amount)||effect.amount<=0)return {status:'observation-boundary',reasons:['gold-amount-unknown']};
    if(!Number.isFinite(draft?.gold)||draft.gold<0)return {status:'observation-boundary',reasons:['current-gold-unknown']};
    return {status:'deterministic',nextState:{...draft,gold:draft.gold+effect.amount},
      events:[{kind:'gold',delta:effect.amount}]};
  }
  if(effect?.transfersAdjacentBloodGems||effect?.scalesWithBloodGemBuff)
    return {status:'observation-boundary',reasons:['blood-gem-effect-requires-transfer-model']};
  if(effect?.nativeCurrentStats&&effect.kind==='stats'){
    const target=[...draft.board||[],...(effect.allowTavernTarget?draft.shop||[]:[])].find(e=>(e.id??e.entityId)===targetId),
      family=_reqDataCurrentSpellcraft(),life=effect.duration==='until-next-turn'?family.statLifetime(draft,spell,target,cardFor):{duration:effect.duration},
      applications=effect.statApplications??effect.keywordStewPrimary,
      statOperations=applications?(Array.isArray(applications)?applications:[applications]).flatMap(group=>
        Array.from({length:group.count},()=>group.target==='board'
          ?draft.board.map(e=>({targetId:e.id??e.entityId,targetZone:'BOARD',attack:group.attack,health:group.health,
            statAttachmentCardId:group.statAttachmentCardId}))
          :[{targetId,targetZone:draft.board.some(e=>(e.id??e.entityId)===targetId)?'BOARD':'SHOP',attack:group.attack,health:group.health,
            statAttachmentCardId:group.statAttachmentCardId}]).flat()):null,
      result=_reqHandKeywordPrimary().projectNative(draft,{...effect,duration:life.duration},targetId,spell,cardFor,
        {cards,applyKeyword:false,...(statOperations?{statOperations}:{})});
    if(result.nextState)family.applyLifetime(result.nextState,life,{targetId,spell});
    return result;
  }
  const board = draft?.board || [];
  if(effect?.kind==='stats-leftmost-friendly'){
    if(targetId!=null||effect.duration!=='permanent'||!board.length||board.some((e,i)=>e.tags?.ZONE!=='PLAY'
      ||e.tags.CARDTYPE!=='MINION'||e.tags.CONTROLLER!==draft.playerId||e.tags.ZONE_POSITION!==i+1||e.tags.DORMANT))
      return {status:'observation-boundary',reasons:['leftmost-current-order-or-owner-unobserved']};
    const result=forecastTargetedSpell(draft,{...effect,kind:'stats'},board[0].id??board[0].entityId,cardFor,spell,{cards});
    return {...result,boardOrder:board.map(e=>({entityId:e.id??e.entityId,cardId:e.cardId,controller:e.tags.CONTROLLER,position:e.tags.ZONE_POSITION}))};
  }
  if (effect?.kind === 'stats-all-friendly' && effect.duration === 'permanent') {
    if (!finiteStat(effect.attack) || !finiteStat(effect.health)
      || board.some(unit => !finiteStat(unit.tags?.ATK) || !finiteStat(unit.tags?.HEALTH)))
      return { status: 'observation-boundary', reasons: ['board-buff-stats-unknown'] };
    const result=spell&&effect.nativeCurrentStats
      ?_reqHandKeywordPrimary().projectNative(draft,effect,null,spell,cardFor,
        {cards,stats:true,applyKeyword:false,recipientIds:board.map(e=>e.id??e.entityId)})
      :{ status: 'deterministic', nextState: { ...draft, board: board.map(unit => ({
        ...unit, tags: { ...unit.tags, ATK: unit.tags.ATK + effect.attack,
          HEALTH: unit.tags.HEALTH + effect.health } })) },
        events: board.map(unit => _reqStatAttachmentReceipt().primaryEvent({
          kind: 'permanent-stats', targetId: unit.id ?? unit.entityId, attack: effect.attack, health: effect.health }, spell)) };
    return spell?.cardId==='BG36_301t'?_reqTavernSpellPrimary().projectSludgeGrowth(result,spell,effect,cardFor):result;
  }
  const index = board.findIndex(unit => (unit.id ?? unit.entityId) === targetId);
  if(index<0&&effect?.kind==='stats'&&effect.allowTavernTarget&&spell&&_reqDataCurrentSpellcraft().IDS.has(spell.cardId)){
    const target=draft.shop?.find(e=>(e.id??e.entityId)===targetId),family=_reqDataCurrentSpellcraft(),
      life=effect.duration==='until-next-turn'?family.statLifetime(draft,spell,target,cardFor):{duration:'permanent'},
      result=_reqHandKeywordPrimary().projectNative(draft,{...effect,duration:life.duration},targetId,spell,cardFor,{cards,applyKeyword:false});
    if(result.nextState)family.applyLifetime(result.nextState,life,{targetId,spell});
    return result;
  }
  if(index<0&&effect?.kind==='stats'&&effect.allowTavernTarget===true&&effect.duration==='permanent'){
    const shop=draft.shop||[],i=shop.findIndex(e=>(e.id??e.entityId)===targetId),target=shop[i];
    if(!target||target.tags?.CONTROLLER!==draft.botPlayerId||target.tags.CARDTYPE!=='MINION'||target.tags.ZONE!=='PLAY'
      ||![target.tags.ATK,target.tags.HEALTH,effect.attack,effect.health].every(finiteStat))
      return {status:'observation-boundary',reasons:['current-tavern-buff-target-unbound']};
    const next=shop.slice();next[i]={...target,tags:{...target.tags,ATK:target.tags.ATK+effect.attack,HEALTH:target.tags.HEALTH+effect.health}};
    return {status:'deterministic',nextState:{...draft,shop:next},events:[_reqStatAttachmentReceipt().primaryEvent({
      kind:'permanent-shop-stats',targetId,targetCardId:target.cardId,
      attack:effect.attack,health:effect.health,trigger:'targeted-current-shop-buff'},spell)]};
  }
  const shopToggle=index<0&&effect?.kind==='stats-and-toggle-keyword'&&effect.allowTavernTarget===true;
  const target=shopToggle?draft.shop?.find(unit=>(unit.id??unit.entityId)===targetId):board[index];
  if (!target) return { status: 'invalid', reasons: ['target-not-on-board'] };
  if (!finiteStat(target.tags?.ATK) || !finiteStat(target.tags?.HEALTH))
    return { status: 'observation-boundary', reasons: ['target-stats-unknown'] };
  if (effect?.kind === 'double-friendly-health-and-taunt' && effect.duration === 'permanent') {
    if(cards?.cardsSource?.sha256&&spell)return require('./bouncer-prize').projectNative(draft,spell,targetId,cardFor,cards);
    const currentHealth = target.tags.HEALTH - target.tags.DAMAGE;
    if (target.tags.CARDTYPE !== 'MINION' || target.tags.ZONE !== 'PLAY'
      || !Number.isInteger(target.tags.CONTROLLER)
      || !finiteStat(target.tags.DAMAGE) || currentHealth <= 0
      || !Number.isSafeInteger(target.tags.HEALTH + currentHealth))
      return { status: 'observation-boundary', reasons: ['health-multiplier-state-incomplete'] };
    const nextBoard = board.slice();
    nextBoard[index] = { ...target, tags: { ...target.tags,
      HEALTH: target.tags.HEALTH + currentHealth, TAUNT: 1 } };
    return { status: 'deterministic', nextState: { ...draft, board: nextBoard },
      events: [{ kind: 'permanent-stats', targetId, attack: 0, health: currentHealth },
        { kind: 'permanent-keyword', targetId, keyword: 'TAUNT' }] };
  }
  // 定向"身材 + 关键词"。只接已经逐个建模的关键词，且必须永久（临时形态另有归属）；
  // 数值必须来自实时槽位（调用方已用 effect.attack 传入），未知就停。
  if (['stats-and-keyword','stats-and-toggle-keyword'].includes(effect?.kind) && effect.duration === 'permanent') {
    const toggle=effect.kind==='stats-and-toggle-keyword';
    const MODELED_KEYWORDS = ['DIVINE_SHIELD','TAUNT'];
    if (!MODELED_KEYWORDS.includes(effect.keyword)||toggle&&effect.keyword!=='TAUNT')
      return { status: 'unsupported', reasons: ['keyword-not-modeled-here'] };
    if (!finiteStat(effect.attack) || !finiteStat(effect.health))
      return { status: 'observation-boundary', reasons: ['buff-stats-unknown'] };
    if (!Number.isSafeInteger(target.tags.ATK + effect.attack)
      || !Number.isSafeInteger(target.tags.HEALTH + effect.health))
      return { status: 'observation-boundary', reasons: ['buff-stats-overflow'] };
    const nextBoard = board.slice();
    const already = require('../data/observed-values').present(target.tags[effect.keyword]);
    if(toggle){
      const current=require('../data/current-visible-state'),value=target.tags.TAUNT;
      if(Object.hasOwn(target.tags,'TAUNT')
        ?![0,1,false,true].includes(value)||!current.currentTag(target,'TAUNT')
        :!current.visible(target))return {status:'observation-boundary',reasons:['toggle-current-taunt-unobserved']};
    }
    if(shopToggle)return _reqHandKeywordPrimary().projectNative(draft,effect,targetId,spell,cardFor,
      {cards,keywordValue:!already});
    nextBoard[index] = { ...target, tags: { ...target.tags,
      ATK: target.tags.ATK + effect.attack, HEALTH: target.tags.HEALTH + effect.health,
      [effect.keyword]: toggle ? (already?0:1) : already ? target.tags[effect.keyword] : 1 } };
    // 已经带着同一个关键词时不重复记关键词收益（只记实际新增的身材）。
    return { status: 'deterministic', nextState: { ...draft, board: nextBoard },
      events: [_reqStatAttachmentReceipt().primaryEvent(
        { kind: 'permanent-stats', targetId, attack: effect.attack, health: effect.health }, spell),
        ...(toggle ? [{kind:'permanent-keyword',targetId,keyword:effect.keyword,value:already?0:1,previousValue:already?1:0}]
          : already ? [] : [{ kind: 'permanent-keyword', targetId, keyword: effect.keyword }])] };
  }
  if (!['stats', 'tavern-half-stats'].includes(effect?.kind)
    || effect.duration !== 'permanent' && !(effect.kind==='stats'&&effect.duration==='until-next-turn')) {
    return { status: 'unsupported', reasons: ['effect-not-deterministic-here'] };
  }

  let attack, health;
  if (effect.kind === 'stats') {
    attack = effect.attack; health = effect.health;
    if (!finiteStat(attack) || !finiteStat(health))
      return { status: 'observation-boundary', reasons: ['buff-stats-unknown'] };
  } else {
    if(spell){
      // Each cast selects from its own current shop, including changes from
      // earlier callbacks. The fixed native stat operation owns all listeners.
      const selection=_reqTavernSpellPrimary().tavernHalfSelection(draft);
      if(selection.status!=='bound')return selection;
      return _reqHandKeywordPrimary().projectNative(draft,
        {kind:'stats',attack:selection.attack,health:selection.health,duration:'permanent'},targetId,spell,cardFor,
        {cards,stats:true,applyKeyword:false});
    }
    const shop = (draft.shop || []).filter(unit => unit.tags?.CARDTYPE === 'MINION');
    if (!shop.length || shop.some(unit => !finiteStat(unit.tags?.ATK)
      || !finiteStat(unit.tags?.HEALTH)))
      return { status: 'observation-boundary', reasons: ['tavern-stats-incomplete'] };
    const highest = Math.max(...shop.map(unit => unit.tags.HEALTH));
    const sources = shop.filter(unit => unit.tags.HEALTH === highest);
    if (sources.length !== 1)
      return { status: 'observation-boundary', reasons: ['highest-health-tie'] };
    attack = Math.floor(sources[0].tags.ATK / 2);
    health = Math.floor(highest / 2);
  }
  const nextBoard = board.slice();
  nextBoard[index] = { ...target, tags: { ...target.tags,
    ATK: target.tags.ATK + attack, HEALTH: target.tags.HEALTH + health } };
  const nextState={...draft,board:nextBoard},life=effect.duration==='until-next-turn'
    ?_reqDataCurrentSpellcraft().statLifetime(draft,spell,target,cardFor):{duration:'permanent'},
    events=[_reqStatAttachmentReceipt().primaryEvent({kind:life.duration==='permanent'?'permanent-stats':'temporary-stats',targetId,attack,health,
      ...(life.duration==='until-next-turn'?{duration:'until-next-turn'}:{}),
      ...(life.duration==='unverified-retention'?{lifetime:life.duration}:{})},spell)];
  _reqDataCurrentSpellcraft().applyLifetime(nextState,life,{attack,health,targetId,spell});
  require('./hero-current-stats').recordTemporaryStatEvents(nextState,events,{sourceEntityId:spell?.id??spell?.entityId,
    sourceCardId:spell?.cardId});
  return {status:'deterministic',nextState,events,...(life.spellCardId?{spellcraftLifetime:life}:{})};
}

const legacyCastIds=new Set(['BG27_005','BG27_005_G','BG28_633','BG28_633_G','BG28_707','BG28_707_G',
 'BG35_883','BG35_883_G','BG36_108','BG36_108_G','BG36_111','BG36_111_G','BG35_921','BG35_921_G']);
const timewarpPassives=require('./season15/timewarp-recruit-passives');
function spellCallbackRoster(state){
 const held=spellTriggerMod.tavernSelfHeldIds;
 return [...(state.board||[]),...(state.hand||[]).filter(e=>held.has(e.cardId))];
}
function spellCallbackPhases(entity,cardFor){
 if(_reqNativeRecruitCast().isOssifier(entity.cardId,cardFor))return ['onTavernSpellCast'];
 if(require('./season15/timewarp-endurer').IDS.has(entity.cardId))return ['afterTavernSpellCast'];
 if(timewarpPassives.NEXT_REFRESH_FEED_IDS.has(entity.cardId))return ['afterTavernSpellCast'];
 if(require('./guide-spell-source').DREADGUARDS.has(entity.cardId))return ['afterTavernSpellCast'];
 if(require('./season15/targeted-gem-mission').definitionMatches(entity.cardId,cardFor))return ['onTavernSpellCast'];
 if(require('./trinket-specialists').trinketSpellResource.BOARD_CAST_RESOURCES.has(entity.cardId))return ['afterTavernSpellCast'];
 if(tcpMod().counterOnlySource(entity.cardId,cardFor))return [];
 const cardId=entity.cardId,text=String(cardFor(cardId)?.text||'');
 if(cardFor(cardId)?.clientBuild===SEASON_15_BUILD&&require('./season15/timewarp-end-growth').isNalaa(cardId))return [];
 if(/^在你的回合结束时/.test(text.replace(/<[^>]*>/g,'').replace(/\s/g,'')))return [];
 const naga=prgMod().nagaQualityIds.has(cardId);
 const modeled=etsgMod().IDS.has(cardId)||gsgMod().handledIds.has(cardId)||spellTriggerMod.jungleKingIds.has(cardId);
 if(!legacyCastIds.has(cardId)&&!naga&&!modeled&&!/施放.{0,8}(?:酒馆)?法术/.test(text))return [];
 const hook=sdkMod().sdk(cardFor(cardId)).mappings[cardId],phases=[];
 if(typeof hook?.onTavernSpellCast==='function')phases.push('onTavernSpellCast');
 if(typeof hook?.afterTavernSpellCast==='function')phases.push('afterTavernSpellCast');
 return phases.length?phases:[naga||fscMod().IDS.has(cardId)?'afterTavernSpellCast':'onTavernSpellCast'];
}
function activeSpellCallbacks(draft,cardFor,source){
 return spellCallbackRoster(draft).filter(e=>!e.tags.SILENCED&&!e.tags.DORMANT&&spellCallbackPhases(e,cardFor).length
  &&!(source==='ordinary'&&spellTriggerMod.isCurrentTavernOnly(e,cardFor(e.cardId))));
}
function forecastLegacySpellWithBoardTriggersBase(draft, effect, targetId, cardFor = () => null, spell = null, { deityGrowth = true, azeriteShopGrowth = true, terrorGrowth = true, handledEngines = null,cards=null,typeCastScenarioPicker=null,callbackPhase=null,callbackEntityId=null,magneticRandom=null,deferFelboarMeal=false,excludeConditionalFelboar=false,resolveFelboarMeal=false,felboarRandom=null,forecastBudget=null,conditionalGeneratedSource=false } = {}) {
  if (spell?.cardId === 'BG28_168'
    && (spell.tags?.TAG_SCRIPT_DATA_NUM_1 != null && spell.tags.TAG_SCRIPT_DATA_NUM_1 !== effect?.attack
      || spell.tags?.TAG_SCRIPT_DATA_NUM_2 != null && spell.tags.TAG_SCRIPT_DATA_NUM_2 !== effect?.health))
    return { status: 'observation-boundary', reasons: ['live-spell-parameters-changed'] };
  const base = callbackPhase&&callbackPhase!=='primary'?{status:'deterministic',nextState:draft,events:[]}:effect?.handKeywordBinding
    ?hkpMod().project(draft,effect,targetId,spell,cardFor,{cards})
    :forecastTargetedSpell(draft, effect, targetId,cardFor,spell,{cards,conditionalGeneratedSource});
  if (base.status !== 'deterministic') return base;
  const hooks = [], mindflayers = [], azerites = [], terrors = [], felboars = [],selfScaling=[],selfUnpriced=[],nagaQuality=[],eachTypeEngines=[];
  let portrait=null,portraitOrder=null;
  const felboar = fscMod();
  const finish = result => {
    let r=result;
    for(const engine of eachTypeEngines){
      if(!r.nextState)break;
      const projected=etsgMod().project(r.nextState,engine,cardFor,{cards,scenarioPicker:typeCastScenarioPicker});
      if(projected.status!=='modeled')return {...r,status:'observation-boundary',knownPrefix:true,
        reasons:[...(r.reasons||[]),projected.reason]};
      r={...r,nextState:projected.nextState,events:[...r.events,...projected.events],
        eachTypeCastSources:[...(r.eachTypeCastSources||[]),engine,...engine.portraits],
        eachTypeSelections:[...(r.eachTypeSelections||[]),projected.selection],
        ...(projected.uncertain?{status:'observation-boundary',knownPrefix:true,
          reasons:[...(r.reasons||[]),'each-type-cast-selection-or-secondary-requires-observation']}:{})};
    }
    r=felboar.apply(r,felboars,{cards,random:felboarRandom,forecastBudget});
    if(nagaQuality.length&&r.nextState&&['deterministic','observation-boundary'].includes(r.status))
      r=prgMod().projectNagaCounters(r,nagaQuality,draft,cardFor);
    return selfUnpriced.length&&r.nextState?{...r,status:'observation-boundary',knownPrefix:true,
      reasons:[...(r.reasons||[]),...selfUnpriced.map(s=>s.reason)],tavernSelfUnpricedSources:selfUnpriced}:r;
  };
  const source = spellTriggerSource(spell, cardFor);
  // A missing or changed local card description is not proof that an observed
  // board engine has no spell trigger. Felboar can consume a random tavern
  // minion on this cast, so its whole-board successor is not deterministic.
  const prg = prgMod(), tcp = tcpMod(), etsg = etsgMod();
  const knownCastEngines = new Set([...legacyCastIds,...prg.nagaQualityIds]);
  for (const unit of spellCallbackRoster(draft)) {
    if (unit.tags?.SILENCED === 1||unit.tags?.DORMANT===1) continue;
    if (handledEngines?.has(unit.cardId)) continue;
    if(tcp.counterOnlySource(unit.cardId,cardFor))continue;
    if(callbackPhase==='primary'||callbackEntityId!=null&&(unit.id??unit.entityId)!==callbackEntityId
      ||callbackPhase&&!spellCallbackPhases(unit,cardFor).includes(callbackPhase))continue;
    if(spellTriggerMod.jungleKingIds.has(unit.cardId)){
      const current=base.nextState.board.find(e=>(e.id??e.entityId)===(unit.id??unit.entityId)&&e.cardId===unit.cardId);
      if(!current)continue;
      const next=spellTriggerMod.projectJungleKingCast(base.nextState,current,cardFor,source);
      if(!next)return finish({...base,status:'observation-boundary',knownPrefix:true,
        reasons:[...(base.reasons||[]),'jungle-king-spell-growth-unobserved']});
      base.nextState=next;
      continue;
    }
    if(etsg.IDS.has(unit.cardId)){
      if((draft.clientBuild??draft.game?.clientBuild)===SEASON_15_BUILD&&require('./season15/timewarp-end-growth').isNalaa(unit.cardId))continue;
      if(source==='ordinary'&&unit.cardId.startsWith('BG28_551'))continue;
      const bound=source!=='unknown'&&etsg.inspect(draft,unit,cardFor);
      if(!bound)return {status:'observation-boundary',reasons:['each-type-cast-current-source-unbound']};
      eachTypeEngines.push(bound);continue;
    }
    const card = cardFor(unit.cardId);
    const text = card?.text || '';
    if(timewarpPassives.NEXT_REFRESH_FEED_IDS.has(unit.cardId)&&source!=='unknown'){
      if(source==='ordinary')continue;
      const feed=timewarpPassives.nextRefreshFeed(unit,draft,card);
      if(!feed)return {status:'observation-boundary',reasons:['next-refresh-demon-feed-source-unbound']};
      base.events.push(feed);
      continue;
    }
    if (card?.clientBuild === SEASON_15_BUILD && timewarpPassives.REFLECTOR_IDS.has(unit.cardId)) {
      const target = (draft.board || []).find(e => (e.id ?? e.entityId) === targetId);
      const shopTarget = (draft.shop || []).find(e => (e.id ?? e.entityId) === targetId);
      // The client can show the reflector's animation with no copied cast.
      // Its SDK hook only copies to a living minion left of a friendly target.
      const inShop = shopTarget?.tags.CONTROLLER === draft.botPlayerId && shopTarget?.tags.CARDTYPE === 'MINION';
      const leftmost = target?.tags.CONTROLLER === draft.playerId && target?.tags.ZONE_POSITION === 1
        && require('../data/current-visible-state').currentTag(target, 'ZONE_POSITION');
      if (inShop || leftmost) continue;
    }
    // The trigger type can be known while a buff's current amounts are
    // missing. Ordinary casts do not need amounts from Tavern-only sources.
    if(source==='ordinary'&&spellTriggerMod.isCurrentTavernOnly(unit,card))continue;
    // A retrospective end-turn copier does not react during the current cast.
    if(/^在你的回合结束时/.test(text.replace(/<[^>]*>/g,'').replace(/\s/g,'')))continue;
    const triggersOnSpell = /施放.{0,8}(?:酒馆)?法术/.test(text);
    if (!triggersOnSpell && !knownCastEngines.has(unit.cardId)) continue;
    if(prg.nagaQualityIds.has(unit.cardId)){
      const bound=prg.nagaSource(draft,unit,cardFor,{qualityOnly:true});
      if(!bound)return {status:'observation-boundary',reasons:['naga-spell-quality-source-unbound']};
      nagaQuality.push(bound);continue;
    }
    if(spellTriggerMod.tavernSelfIds.has(unit.cardId)){
      if(source==='ordinary')continue;
      const selfModel=spellTriggerMod,owned=selfModel.tavernSelfHeldIds.has(unit.cardId),
        growth=source==='tavern'&&selfModel.currentTavernSelfGrowth(unit,cardFor,draft.playerId??spell?.tags?.CONTROLLER,cards);
      if(!growth||owned&&(!finiteStat(unit.tags?.ATK)||!finiteStat(unit.tags?.HEALTH))){
        if(!owned)return {status:'observation-boundary',reasons:['tavern-self-scaling-current-source-unbound']};
        selfUnpriced.push({entityId:unit.id??unit.entityId,cardId:unit.cardId,zone:unit.tags?.ZONE,
          reason:'tavern-self-scaling-current-source-unbound:'+unit.cardId+':'+(unit.id??unit.entityId)});continue;
      }
      selfScaling.push({entityId:unit.id??unit.entityId,cardId:unit.cardId,...growth});continue;
    }
    if (felboar.IDS.has(unit.cardId)) {
      if(excludeConditionalFelboar)continue;
      const deferTargets=deferFelboarMeal?()=>felboar.deferrableShop(draft,cardFor,activeSpellCallbacks(draft,cardFor,source)):null;
      const counter = felboar.inspect(unit, cardFor, draft.playerId ?? spell?.tags?.CONTROLLER, source,
        {deferTargets,resolveMeal:resolveFelboarMeal&&Array.isArray(draft.shop)});
      if (counter.status !== 'known') return counter;
      felboars.push(counter.source);
      continue;
    }
    if (['BG28_707','BG28_707_G'].includes(unit.cardId)) {
      const stats = require('../data/patch-history').azeriteGrowth(card);
      if (source === 'ordinary' && stats && !stats.exactCurrent) continue;
      if (!azeriteShopGrowth || source !== 'tavern' || !stats)
        return { status: 'observation-boundary', reasons: ['azerite-source-or-effect-unverified'] };
      const owner=draft.playerId??spell?.tags?.CONTROLLER;
      if(stats.exactCurrent&&(!Number.isSafeInteger(owner)||unit.tags?.CONTROLLER!==owner||unit.tags.ZONE!=='PLAY'
        ||unit.tags.CARDTYPE!=='MINION'||unit.tags.TAG_SCRIPT_DATA_NUM_1!==stats.parameterAttack||unit.tags.TAG_SCRIPT_DATA_NUM_2!==stats.parameterHealth
        ||!require('../data/current-script-slots').unused(unit,3)))
        return {status:'observation-boundary',reasons:['azerite-current-source-unbound']};
      const castLiteral=require('../data/cast-growth-source'),parameters={TAG_SCRIPT_DATA_NUM_1:stats.parameterAttack,TAG_SCRIPT_DATA_NUM_2:stats.parameterHealth};
      if(stats.exactCurrent&&(!castLiteral.currentMatches(unit.cardId,unit.tags.CARDTEXT,parameters)
        ||!castLiteral.currentMatches(unit.cardId,unit.cardText,parameters)))return {status:'observation-boundary',reasons:['azerite-current-text-changed']};
      if (unit.tags?.TAG_SCRIPT_DATA_NUM_1 != null && unit.tags.TAG_SCRIPT_DATA_NUM_1 !== (stats.parameterAttack??stats.attack)
        || unit.tags?.TAG_SCRIPT_DATA_NUM_2 != null && unit.tags.TAG_SCRIPT_DATA_NUM_2 !== (stats.parameterHealth??stats.health))
        return { status: 'observation-boundary', reasons: ['azerite-live-parameters-changed'] };
      azerites.push({ entityId: unit.id ?? unit.entityId,cardId:unit.cardId, ...stats,
        ...(stats.exactCurrent?{source:{family:'azerite',entityId:unit.id??unit.entityId,cardId:unit.cardId,dbfId:card.dbfId,owner,
          zone:'PLAY',scope:'visible-shop-recipients-only',triggers:stats.triggers,ruleText:card.text,
          parameters:{TAG_SCRIPT_DATA_NUM_1:stats.parameterAttack,TAG_SCRIPT_DATA_NUM_2:stats.parameterHealth}}}:{}) });
      continue;
    }
    if (['BG27_005', 'BG27_005_G'].includes(unit.cardId)) {
      const growth = hooktailGrowth(unit, cardFor),owner=draft.playerId??spell?.tags?.CONTROLLER;
      if (!growth||growth.source&&(unit.tags.ZONE!=='PLAY'||unit.tags.CONTROLLER!==owner))
        return { status: 'observation-boundary', reasons: [`spell-trigger-unmodeled:${unit.cardId}`] };
      if (source === 'unknown')
        return { status: 'observation-boundary', reasons: ['spell-source-classification-unknown'] };
      if (source === 'ordinary') continue;
      hooks.push({ entityId: unit.id ?? unit.entityId, cardId: unit.cardId, attackEach: growth.attack,
        ...(growth.health?{healthEach:growth.health}:{}),...(growth.source?{source:growth.source}:{}) });
      continue;
    }
    if (['BG36_108', 'BG36_108_G'].includes(unit.cardId)) {
      if (source === 'ordinary') continue;
      const stats = mindflayerStats(unit, cardFor);
      if (!deityGrowth || !stats)
        return { status: 'observation-boundary', reasons: [`spell-trigger-unmodeled:${unit.cardId}`] };
      if (source !== 'tavern' || !deityReady(draft.deity))
        return { status: 'observation-boundary', reasons: ['deity-or-spell-source-unobserved'] };
      if (unit.tags?.CONTROLLER !== draft.deity.playerId)
        return { status: 'observation-boundary', reasons: ['deity-engine-owner-unproven'] };
      const portraitApi=require('./deity-portrait-source'),currentPortrait=portraitApi.inspect(draft,cardFor);
      if(currentPortrait.status==='observation-boundary')return currentPortrait;
      if(currentPortrait.status==='bound'){
        portraitOrder=portraitApi.boardOrder(draft);
        if(!stats.source||!portraitOrder)return {status:'observation-boundary',reasons:['mindslasher-neighbor-trinket-order-unobserved']};
        portrait=currentPortrait.source;
      }
      // A captured God card in hand/on board has additional interactions.
      // This first model covers the positively observed off-board resource.
      if ([...(draft.board || []), ...(draft.hand || [])].some(e =>
        e.tags?.BACON_OLD_GOD === 1 || cardFor(e.cardId)?.mechanics?.includes('BACON_OLD_GOD'))
        &&(!stats.source||!_reqDeitySpellSource().materializedSupported(draft,cardFor)))
        return { status: 'observation-boundary', reasons: ['materialized-deity-unmodeled'] };
      const at=portraitOrder?.findIndex(e=>e.entityId===(unit.id??unit.entityId)),neighbors=portraitOrder?
        [portraitOrder[at-1],portraitOrder[at+1]].filter(Boolean).map(e=>e.entityId):[];
      mindflayers.push({ entityId: unit.id ?? unit.entityId, cardId: unit.cardId, ...stats,neighbors });
      continue;
    }
    if (['BG36_111', 'BG36_111_G'].includes(unit.cardId)) {
      const stats = terrorStats(unit, cardFor);
      if (source === 'ordinary' && stats) continue;
      if (!deityGrowth || !terrorGrowth || !stats || source !== 'tavern'
        || !deityReady(draft.deity) || unit.tags?.CONTROLLER !== draft.deity.playerId)
        return { status: 'observation-boundary', reasons: ['terror-effect-or-deity-unverified'] };
      if ([...(draft.board || []), ...(draft.hand || [])].some(e =>
        e.tags?.BACON_OLD_GOD === 1 || cardFor(e.cardId)?.mechanics?.includes('BACON_OLD_GOD'))
        &&(!stats.source||!_reqDeitySpellSource().materializedSupported(draft,cardFor)))
        return { status: 'observation-boundary', reasons: ['materialized-deity-unmodeled'] };
      if ((draft.board || []).some(e => e.tags?.CONTROLLER !== draft.deity.playerId))
        return { status: 'observation-boundary', reasons: ['terror-recipient-owner-unproven'] };
      terrors.push({ entityId: unit.id ?? unit.entityId, cardId: unit.cardId, ...stats });
      continue;
    }
    // An explicitly Tavern-only trigger does not fire on a positively
    // identified ordinary spell. Any-spell or unavailable rules still stop.
    if (source === 'ordinary' && /施放.{0,8}酒馆法术/.test(text)) continue;
    return { status: 'observation-boundary', reasons: [`spell-trigger-unmodeled:${unit.cardId}`] };
  }
  const shopEvents = [],azeriteMetadata=azerites.some(a=>a.source)?{azeriteSources:azerites.filter(a=>a.source).map(a=>a.source)}:{};
  let shop = base.nextState.shop;
  for(const engine of azerites.filter(a=>a.exactCurrent)){
    const current={...base.nextState,shop},recipients=[];
    for(const unit of shop||[]){
      if(unit.tags?.CARDTYPE!=='MINION')continue;
      const owned=Number.isSafeInteger(current.botPlayerId)&&current.botPlayerId>0&&unit.tags.CONTROLLER===current.botPlayerId
        &&unit.tags.CONTROLLER!==current.playerId&&unit.tags.ZONE==='PLAY'
        &&shop.filter(e=>(e.id??e.entityId)===(unit.id??unit.entityId)).length===1,
        types=owned&&require('../data/current-effective-races').read(unit,current,cardFor);
      if(!types)return finish({...base,...azeriteMetadata,status:'observation-boundary',knownPrefix:true,
        nextState:current,events:[...base.events,...shopEvents],reasons:['azerite-shop-current-types-unobserved']});
      if(types.races.some(r=>r==='ELEMENTAL'||r==='ALL'))recipients.push(unit);
    }
    const statOperations=Array.from({length:engine.triggers},()=>recipients.map(unit=>({
      targetId:unit.id??unit.entityId,targetZone:'SHOP',attack:engine.parameterAttack,health:engine.parameterHealth}))).flat(),
      actor=current.board.find(e=>(e.id??e.entityId)===engine.entityId&&e.cardId===engine.cardId),
      r=_reqHandKeywordPrimary().projectNative(current,{kind:'stats',duration:'permanent'},null,actor,cardFor,
        {cards,stats:true,applyKeyword:false,statOperations});
    if(r.nextState){
      base.nextState=r.nextState;shop=r.nextState.shop;
      shopEvents.push(...(r.events||[]).map(({primarySpellEffect,...event})=>({...event,
        kind:event.zone==='shop'?'permanent-shop-stats':event.kind,
        targetCardId:r.nextState[event.zone||'shop']?.find(e=>(e.id??e.entityId)===event.targetId)?.cardId,
        sourceEntityId:event.sourceEntityId??engine.entityId,sourceCardId:event.sourceCardId??engine.cardId,
        trigger:'azerite-tavern-cast'})));
    }
    if(r.status!=='deterministic')return finish({...base,...azeriteMetadata,status:'observation-boundary',knownPrefix:true,
      nextState:{...base.nextState,shop},events:[...base.events,...shopEvents],
      reasons:r.reasons??[r.reason??'azerite-shop-native-callback-unobserved']});
    base.nextState.shopRaceBuffs=require('./shop-race-buff-ledger').plannedTribalShop(base.nextState.shopRaceBuffs,
      base.nextState,actor,{attack:engine.parameterAttack*engine.triggers,health:engine.parameterHealth*engine.triggers},
      {sourceKind:'spell-cast'});
  }
  const arithmeticAzerites=azerites.filter(a=>!a.exactCurrent);
  if (arithmeticAzerites.length) {
    shop = (shop || []).map(unit => {
      if (unit.tags?.CARDTYPE !== 'MINION') return unit;
      const races = cardFor(unit.cardId)?.races;
      if (!Array.isArray(races)) return null;
      if (!races.includes('ELEMENTAL') && !races.includes('ALL')) return unit;
      if (!finiteStat(unit.tags.ATK) || !finiteStat(unit.tags.HEALTH)) return null;
      const attack = arithmeticAzerites.reduce((sum,e)=>sum+e.attack,0);
      const health = arithmeticAzerites.reduce((sum,e)=>sum+e.health,0);
      shopEvents.push({kind:'permanent-shop-stats',targetId:unit.id??unit.entityId,targetCardId:unit.cardId,
        sourceCardId:arithmeticAzerites[0].cardId,sourceCardIds:[...new Set(arithmeticAzerites.map(a=>a.cardId))],attack,health,trigger:'azerite-tavern-cast'});
      return {...unit,tags:{...unit.tags,ATK:unit.tags.ATK+attack,HEALTH:unit.tags.HEALTH+health}};
    });
    if (shop.some(unit=>unit==null))
      return {status:'observation-boundary',reasons:['azerite-shop-races-or-stats-unobserved']};
  }
  const selfModel=_reqSpellTriggerSource(),
    heldSelfScaling=source==='tavern'&&(draft.hand||[]).some(e=>selfModel.tavernSelfIds.has(e.cardId)&&!selfModel.tavernSelfHeldIds.has(e.cardId)),
    legacySelfScaling=selfScaling.some(e=>!selfModel.tavernSelfHeldIds.has(e.cardId));
  const selfBoundary=legacySelfScaling||heldSelfScaling?{status:'observation-boundary',knownPrefix:true,castCount:1,
    reasons:['tavern-self-scaling-aura-history-hand-and-removal-unmodeled']}:{};
  const arithmeticHooks=hooks.filter(h=>!h.source),hooktailSources=hooks.filter(h=>h.source).map(h=>h.source);
  for(const hook of hooks){
    if(!hook.source)continue;
    const next=require('./state-semantics').makeSearchState({...base.nextState,shop}),
      actor=next.board.find(e=>(e.id??e.entityId)===hook.entityId&&e.cardId===hook.cardId),
      r=_reqSdkEndTurn().project(next,actor,{cards:cards??require('./automatic-gem-battlecry').forCardFunction(cardFor),
        projectedOrder:true,random:magneticRandom,spellCast:{
          pair:[hook.source.parameters.TAG_SCRIPT_DATA_NUM_1,hook.source.parameters.TAG_SCRIPT_DATA_NUM_2],spellCardId:spell.cardId}});
    if(r.status==='random-branch')return r;
    if(r.status!=='modeled')return finish({...base,status:'observation-boundary',knownPrefix:true,
      hooktailSources,reasons:[...(base.reasons||[]),r.reason??'hooktail-native-callback-unmodeled']});
    base.nextState=next;shop=next.shop;
    base.events.push(...r.events.map(({primarySpellEffect,...event})=>({...event,
      kind:event.kind??(event.lifetime==='until-next-turn'?'temporary-stats':'permanent-stats'),
      sourceEntityId:event.sourceEntityId??hook.entityId,sourceCardId:event.sourceCardId??hook.cardId,
      trigger:'sdk-hooktail-tavern-cast'})));
    const unpriced=[...(r.unpriced||[]),
      ...(next.flags?.nativeThresholdObservationRequired?['threshold-shield-one-shot-state-unobserved']:[]),
      ...(next.flags?.nativeStatQuestObservationRequired?['native-stat-quest-state-unobserved']:[])];
    if(unpriced.length)return finish({...base,status:'observation-boundary',knownPrefix:true,
      hooktailSources,reasons:[...(base.reasons||[]),...unpriced]});
  }
  const deityEngines=[...mindflayers,...terrors],sdkDeity=deityEngines.length>0&&deityEngines.every(e=>e.source);
  if(sdkDeity){
    // Current complete sources use the pinned callbacks, including an actual
    // God body and portrait neighbours. Historical fixtures retain their old
    // unbound arithmetic below; current callbacks are never applied twice.
    for(const unit of draft.board){const engine=deityEngines.find(e=>e.entityId===(unit.id??unit.entityId));if(!engine)continue;
      const r=_reqDeitySpellSource().project(base.nextState,engine,cardFor,cards);
      if(r.status!=='modeled')return {status:'observation-boundary',reasons:[r.reason]};
      base.nextState=r.nextState;base.events.push(...r.events);
    }
  }
  const arithmeticMindflayers=sdkDeity?[]:mindflayers,arithmeticTerrors=sdkDeity?[]:terrors;
  if (!hooks.length && !mindflayers.length && !terrors.length&&!selfScaling.length) return finish({ ...base,...azeriteMetadata,...selfBoundary,
    nextState: { ...base.nextState, shop }, events: [...base.events,...shopEvents] });
  const attack = arithmeticHooks.reduce((sum, hook) => sum + hook.attackEach, 0);
  const hookHealth=arithmeticHooks.reduce((sum,hook)=>sum+(hook.healthEach||0),0);
  const terrorAttack = arithmeticTerrors.reduce((n, e) => n + e.attack, 0);
  const terrorHealth = arithmeticTerrors.reduce((n, e) => n + e.health, 0);
  const board = base.nextState.board.map(unit => {
    const self = arithmeticMindflayers.find(source => source.entityId === (unit.id ?? unit.entityId)),aura=selfScaling.find(source=>source.entityId===(unit.id??unit.entityId));
    const neighbors=arithmeticMindflayers.filter(source=>source.neighbors.includes(unit.id??unit.entityId)),
      neighborAttack=neighbors.reduce((sum,e)=>sum+e.attack,0),neighborHealth=neighbors.reduce((sum,e)=>sum+e.health,0),
      nextAttack=unit.tags.ATK+attack+(self?.attack||0)+(aura?.attack||0)+terrorAttack+neighborAttack,
      nextHealth=unit.tags.HEALTH+(self?.health||0)+(aura?.health||0)+terrorHealth+hookHealth+neighborHealth;
    if (!finiteStat(unit.tags?.ATK) || (self || aura || terrors.length||hookHealth||neighbors.length) && !finiteStat(unit.tags?.HEALTH)
      ||!Number.isSafeInteger(nextAttack)||nextAttack<0||(self||aura||terrors.length||hookHealth||neighbors.length)&&(!Number.isSafeInteger(nextHealth)||nextHealth<0)) return null;
    return { ...unit, tags: { ...unit.tags, ATK: nextAttack,
      ...(self || aura || terrors.length||hookHealth||neighbors.length ? { HEALTH: nextHealth } : {}) } };
  });
  if (board.some(unit => unit == null))
    return { status: 'observation-boundary', reasons: ['hooktail-recipient-stats-unknown'] };
  const hand=(base.nextState.hand||[]).map(unit=>{
    const aura=selfScaling.find(e=>e.entityId===(unit.id??unit.entityId)&&selfModel.tavernSelfHeldIds.has(e.cardId));
    return aura?{...unit,tags:{...unit.tags,ATK:unit.tags.ATK+aura.attack,HEALTH:unit.tags.HEALTH+aura.health}}:unit;
  });
  const deityAttack = arithmeticMindflayers.reduce((sum, source) => sum + source.attack, terrorAttack);
  const deityHealth = arithmeticMindflayers.reduce((sum, source) => sum + source.health, terrorHealth);
  return finish({ status: 'deterministic',...azeriteMetadata,...selfBoundary,
    ...(base.boardOrder?{boardOrder:base.boardOrder}:{}),
    ...(portrait?{deityPortraitSources:[portrait],boardOrder:portraitOrder}:{}),
    ...([...mindflayers,...terrors].some(e=>e.source)?{deitySpellSources:[...mindflayers,...terrors].filter(e=>e.source).map(e=>e.source)}:{}),
    // Keep the existing typed cast-growth proof carrier; source.family
    // distinguishes a current self aura from a permanent Hooktail buff.
    ...(hooks.some(h=>h.source)||selfScaling.length?{hooktailSources:[...hooks.filter(h=>h.source).map(h=>h.source),...selfScaling.map(h=>h.source)]}:{}),nextState: { ...base.nextState, board, hand, shop,
      ...(mindflayers.length || terrors.length ? { deity: { ...base.nextState.deity, attack: base.nextState.deity.attack + deityAttack,
        health: base.nextState.deity.health + deityHealth } } : {}) },
    events: [...base.events, ...shopEvents,...selfScaling.map(e=>({kind:'current-aura-stats',lifetime:'aura',zone:e.source.zone==='HAND'?'hand':'board',targetId:e.entityId,targetCardId:e.cardId,
      sourceEntityId:e.entityId,sourceCardId:e.cardId,attack:e.attack,health:e.health,trigger:'sdk-tavern-self-scaling'})), ...(arithmeticHooks.length ? [{ kind: hookHealth?'permanent-board-stats':'permanent-board-attack',
      sourceCardId: 'BG27_005', sourceCount: arithmeticHooks.length, attackEach: attack,
      ...(hookHealth?{healthEach:hookHealth}:{}),
      spellSource: source, spellEntityId: spell.id ?? spell.entityId, sources: arithmeticHooks }] : []),
      ...arithmeticTerrors.flatMap(engine => [
        ...board.map(unit => ({ kind: 'permanent-stats', targetId: unit.id ?? unit.entityId,
          targetCardId: unit.cardId, sourceEntityId: engine.entityId, sourceCardId: engine.cardId,
          attack: engine.attack, health: engine.health, trigger: 'terror-tavern-cast' })),
        { kind: 'permanent-deity-stats', targetId: `player:${draft.deity.playerEntityId}:deity`,
          playerEntityId: draft.deity.playerEntityId, sourceEntityId: engine.entityId,
          sourceCardId: engine.cardId, attack: engine.attack, health: engine.health },
      ]),
      ...arithmeticMindflayers.flatMap(engine => [
        ...engine.neighbors.map(targetId=>({kind:'permanent-stats',targetId,sourceEntityId:engine.entityId,
          sourceCardId:engine.cardId,attack:engine.attack,health:engine.health,trigger:'mindslasher-portrait-neighbor-cast'})),
        { kind: 'permanent-stats', targetId: engine.entityId, sourceEntityId: engine.entityId,
          sourceCardId: engine.cardId, attack: engine.attack, health: engine.health,
          trigger: 'mindflayer-tavern-cast' },
        { kind: 'permanent-deity-stats', targetId: `player:${draft.deity.playerEntityId}:deity`,
          playerEntityId: draft.deity.playerEntityId, sourceEntityId: engine.entityId,
          sourceCardId: engine.cardId, attack: engine.attack, health: engine.health },
      ])] });
}

function recordExecutedTavernSelfLayers(result,draft,cardFor,cards,oldCount,newCount){
  const model=require('../data/history-self-scaling');
  for(const event of result.events||[]){
    if(event.kind!=='current-aura-stats'||event.trigger!=='sdk-tavern-self-scaling'
      ||!/^BG34_110(?:_G)?$/.test(event.sourceCardId)||event.targetId!==event.sourceEntityId)continue;
    const entity=result.nextState?.[event.zone==='hand'?'hand':'board']?.find(e=>(e.id??e.entityId)===event.targetId&&e.cardId===event.sourceCardId);
    if(!entity)continue;
    const layer=model.recordExecutedIncrement(entity,{globalKey:'TavernSpellsCastThisGame',owner:draft.playerId,
      oldCount,newCount,pair:model.currentPair(entity,cards??cardFor),attack:event.attack,health:event.health,
      eventType:'projected-tavern-cast-self-aura'});
    if(layer)entity.currentHistorySelfScalingLayer=layer;
  }
  return result;
}
function advanceTavernCastHistory(projected,draft,spell,cardFor,cards){
  const counter=_reqGlobalInfoState().select(draft)?.TavernSpellsCastThisGame,
    cast=projected.nextState&&(projected.status==='deterministic'||projected.knownPrefix===true)&&spellTriggerSource(spell,cardFor)==='tavern';
  if(cast){
    const nextState={...projected.nextState,lastTavernSpell:{cardId:spell.cardId,basis:'projected-known-cast'}};
    require('./tavern-spell-turn-progress').project(draft,nextState,1);
    projected={...projected,nextState};
  }
  return recordExecutedTavernSelfLayers(projected,draft,cardFor,cards,counter??null,
    cast&&Number.isSafeInteger(counter)&&counter>=0?counter+1:null);
}
function forecastLegacySpellWithBoardTriggers(draft,effect,targetId,cardFor,spell,options){
  if(options?.callbackEntityId!=null){
    const entity=draft.board.find(e=>(e.id??e.entityId)===options.callbackEntityId),native=_reqNativeRecruitCast();
    const resources=require('./trinket-specialists').trinketSpellResource;
    const reflection=require('./season15/timewarp-reflection');
    if(entity&&reflection.ids.has(entity.cardId))return reflection.project(draft,entity,spell,targetId,cardFor,options.cards,options);
    if(entity&&resources.BOARD_CAST_RESOURCES.has(entity.cardId))return resources.projectBoardCastResource(draft,entity,spell,cardFor,
      {castInputEntityId:options.castInputEntityId,targetId});
    if(entity&&native.IDS.has(entity.cardId))return native.project(draft,entity,spell,targetId,cardFor,
      {cards:options.cards,callbackPhase:options.callbackPhase,random:options.magneticRandom,skipMagneticNative:options.skipMagneticNative,
       castInputEntityId:options.castInputEntityId,castIndex:options.castIndex});
  }
  const result=forecastLegacySpellWithBoardTriggersBase(draft,effect,targetId,cardFor,spell,options);
  if(spell?.projectionOnly&&spell.castOrigin?.castSource==='trinket')return result;
  if(options?.callbackPhase&&options.callbackPhase!=='primary'){
    const count=_reqGlobalInfoState().select(draft)?.TavernSpellsCastThisGame;
    return recordExecutedTavernSelfLayers(result,draft,cardFor,options?.cards,
      Number.isSafeInteger(count)&&count>0?count-1:null,count??null);
  }
  const projected=tcpMod().apply(
    ssMod().applySpellSiphon(draft,result,spell,cardFor),spell,cardFor,{cards:options?.cards});
  return advanceTavernCastHistory(projected,draft,spell,cardFor,options?.cards);
}
function forecastUnlinkedSpellWithBoardTriggers(draft,effect,targetId,cardFor=()=>null,spell=null,options={}) {
  const tribalPrimaryRandom=options.tribalPrimaryRandom??draft.tribalPrimaryRandom,
    fourPrimaryRandom=options.fourPrimaryRandom??draft.fourPrimaryRandom,
    heldGemRandom=options.heldGemRandom??draft.heldGemRandom,
    cards=options.cards!==undefined?options.cards:draft.cards;
  options={...options,castInputEntityId:options.castInputEntityId??(!options.generatedCast?(spell?.id??spell?.entityId):null),
    ...(!options.generatedCast&&['gain-free-refresh','gain-gold'].includes(effect?.kind)?{deferFelboarMeal:true}:{}),
    ...(cards!==undefined?{cards}:{}),
    ...(tribalPrimaryRandom?{tribalPrimaryRandom}:{}),...(fourPrimaryRandom?{fourPrimaryRandom}:{}),...(heldGemRandom?{heldGemRandom}:{})};
  if(options.conditionalBoardValue&&effect.kind==='stats-all-friendly'){
    const felboar=fscMod(),callbacks=activeSpellCallbacks(draft,cardFor,spellTriggerSource(spell,cardFor));
    options.excludeConditionalFelboar=callbacks.some(e=>felboar.IDS.has(e.cardId))
      &&felboar.independentBoardCast(draft,cardFor,callbacks);
  }
  const primary=options.generatedCast?require('./generated-tavern-cast').primary(draft,options.generatedCast,cardFor)
    :_reqTavernSpellPrimary().inspectPrimarySpell(draft,effect,spell,cardFor,
      {legacyArithmeticOnly:options.legacyArithmeticOnly===true,targetId});
  if(primary.status==='observation-boundary')return primary;
  if(options.generatedCast)effect=primary.effect;
  if(primary.status==='bound'&&primary.source.effectKind==='stats-deity')effect={...effect,deityPrimarySource:primary.source};
  if(primary.status==='bound'&&primary.source.nativeRecipients)effect={...effect,nativeTavernPrimarySource:primary.source};
  const assignment=stsMod().inspect(draft,effect,spell,cardFor);
  if(assignment.status==='observation-boundary')return assignment;
  if(assignment.status==='bound')effect={...effect,statAssignmentSource:assignment.source};
  const handKeyword=options.generatedCast?.castSource==='trinket'?{status:'not-applicable'}
    :hkpMod().inspect(draft,effect,spell,cardFor);
  if(handKeyword.status==='observation-boundary')return handKeyword;
  if(handKeyword.status==='bound')effect={...effect,handKeywordBinding:handKeyword.source};
  const eonar=spell?.cardId==='BG35_912'?require('./eonar-native'):null,eonarSelection=eonar?.inspect(draft,effect,targetId,spell,cardFor);
  if(eonar&&!eonarSelection?.schema)return eonarSelection;
  if(eonar)effect={...effect,eonarSelection};
  const acquisition=require('./minion-acquisition-native').configs[spell?.cardId]?require('./minion-acquisition-native'):null,
    acquisitionSelection=acquisition?.inspect(draft,effect,targetId,spell,cardFor);
  if(acquisition&&acquisitionSelection?.status!=='bound')return acquisitionSelection;
  if(acquisition)effect={...effect,acquisitionSelection};
  const tribal=['BG28_888','BG34_272'].includes(spell?.cardId)?_reqTribalPrimarySpells():null,
    tribalSelection=tribal?.inspect(draft,effect,targetId,spell,cardFor);
  if(tribal&&tribalSelection?.status!=='bound')return tribalSelection;
  if(tribal)effect={...effect,tribalSelection,...(options.tribalPrimaryRandom?{tribalPrimaryRandom:options.tribalPrimaryRandom}:{})};
  const nature=spell?.cardId==='BG28_845'?require('./nature-blessing-native'):null,
    natureSelection=nature?.inspect(draft,effect,targetId,spell,cardFor);
  if(natureSelection?.status!=='bound'&&nature)return natureSelection;
  if(nature)effect={...effect,natureSelection};
  const four=effect?.kind==='stats-four-friendly'?_reqFourFriendlySpell():null,
    selection=four?{...four.inspect(draft),sourceEntityId:spell?.id??spell?.entityId,sourceCardId:spell?.cardId}:null,originalEffect=effect;
  if(four){
    if(primary.status!=='bound'||selection.status!=='bound')return selection;
    effect={...effect,fourSelection:selection,...(fourPrimaryRandom?{fourPrimaryRandom}:{})};
  }
  if(spell?.cardId==='BG32_337'&&require('../data/effects').effectProfile(spell.cardId,{getCard:cardFor}))
    effect=require('./keyword-stew').effect(effect,draft.board);
  const guide=gsgMod();
  const salePrimaryKind=require('../data/effects').HAND_KNOWN_SPELL_BINDINGS[spell?.cardId]?.kind,
   projectCastPrimary=['sell-transfer-left-elemental','sell-transfer-random-friendly'].includes(salePrimaryKind)&&!options.generatedCast?options.projectCastPrimary:null;
  const bindChoicePrimary=options.bindChoicePrimary;
  let selectedSource=spell;
  const trinket=require('./trinket-spell-cast'),beforeCast=require('./spell-specialists').bubbleCrown,nativeCast=_reqNativeRecruitCast(),
   staged=!!projectCastPrimary||(draft.trinkets||[]).some(e=>trinket.RULES[e.cardId]||e.cardId===beforeCast.ID)
    ||spellCallbackRoster(draft).some(e=>!e.tags?.SILENCED&&!e.tags?.DORMANT&&nativeCast.IDS.has(e.cardId))
    ||Number.isSafeInteger(spell?.tags?.CONTROLLER)&&spellCallbackRoster(draft).some(e=>!e.tags?.SILENCED&&!e.tags?.DORMANT&&spellCallbackPhases(e,cardFor).length),
   castStages=staged?{before:state=>{
    const stage=beforeCast.apply(state,cardFor,bindChoicePrimary?selectedSource:null);
    if(stage.castSource)selectedSource=stage.castSource;
    return stage;
   },roster:spellCallbackRoster,phases:e=>spellCallbackPhases(e,cardFor),
    board:(state,primary,entity,phase,castIndex)=>forecastLegacySpellWithBoardTriggers(state,primary,targetId,cardFor,spell,
      {...options,handledEngines:guide.handledIds,callbackPhase:phase,callbackEntityId:entity.id??entity.entityId,castIndex}),
    trinkets:(state,primary,phase,castIndex)=>trinket.apply(state,{status:'deterministic',nextState:state,events:[]},
      {spell,targetId,cardFor,effect:primary,cards:options.cards,phase,castIndex,random:options.magneticRandom,skipNative:options.skipMagneticNative,castInputEntityId:options.castInputEntityId})}:null;
  const singleCastBase=(state,primary)=>{
    if(options.generatedCast){
      const rebound=forecastUnlinkedSpellWithBoardTriggers(state,primary,targetId,cardFor,spell,{...options,primaryOnly:true});
      return {...rebound,castPrimaryEffect:rebound.generatedEffect??primary,
        generatedPrimaries:[{source:rebound.primarySpellSource,fourRecipients:rebound.fourRecipients}]};
    }
    // The selected branch was bound before its source left the search hand.
    // A before-cast callback can still strengthen that source for this cast.
    if(bindChoicePrimary&&selectedSource!==spell)primary=bindChoicePrimary(selectedSource);
    // A discard callback casts the exact spell already removed from HAND.
    // Its last held parameters were bound before the callback started.
    if(!bindChoicePrimary&&!options.discardSelfCast&&state.flags?.tavernSpellQualityProjections?.[spell?.id??spell?.entityId]){
      const source=state.hand.find(e=>(e.id??e.entityId)===(spell.id??spell.entityId)),
       profile=source&&guide.currentGuideProfile(source,state,{cards:options.cards??{getCard:cardFor}});
      if(!profile||profile.executionReady===false)return {status:'observation-boundary',reasons:['before-cast-current-primary-requires-observation']};
      const rebound=forecastUnlinkedSpellWithBoardTriggers(state,profile.effect,targetId,cardFor,source,{...options,primaryOnly:true});
      return {...rebound,castPrimaryEffect:profile.effect};
    }
    const base=forecastLegacySpellWithBoardTriggers(state,primary,targetId,cardFor,selectedSource,
      {...options,handledEngines:guide.handledIds,...(castStages?{callbackPhase:'primary'}:{})});
    return castStages?(selectedSource===spell?base:{...base,castPrimaryEffect:primary})
     :trinket.apply(state,base,{spell,targetId,cardFor,effect:primary,cards:options.cards,castInputEntityId:options.castInputEntityId});
  };
  const singleCast=(state,primary,stage)=>{
    const base=singleCastBase(state,primary);
    return projectCastPrimary?projectCastPrimary(base,{state,effect:primary,targetId,spell,...stage}):base;
  };
  let result=options.primaryOnly?forecastLegacySpellWithBoardTriggers(draft,effect,targetId,cardFor,spell,
    {...options,handledEngines:guide.handledIds,callbackPhase:'primary'})
    :guide.forecastGuideSpell(draft,effect,targetId,cardFor,spell,singleCast,{...options,castStages,projectCastPrimary});
  if(options.deferFelboarMeal&&result.nextState?.flags?.deferredFelboarMeal&&!draft.flags?.deferredFelboarMeal)
    result={...result,status:'observation-boundary',knownPrefix:true,reasons:[...(result.reasons||[]),fscMod().MEAL_BOUNDARY]};
  if(options.excludeConditionalFelboar)result={...result,unpricedConditionalFelboar:true};
  if(four&&(!options.generatedCast||options.primaryOnly))result=four.decorate(result,draft,originalEffect,selection);
  if(options.generatedCast&&options.primaryOnly)result={...result,generatedEffect:effect};
  if(nature)result=nature.decorate(result,natureSelection);
  if(tribal)result=tribal.decorate(result,tribalSelection);
  if(acquisition)result=acquisition.decorate(result,acquisitionSelection);
  if(eonar)result=eonar.decorate(result,eonarSelection);
  if(handKeyword.status==='bound')result={...result,handKeywordPrimarySource:handKeyword.source};
  if(assignment.status==='bound')result={...result,statAssignmentSource:assignment.source};
  if(assignment.status==='bound'&&result.nextState?.flags?.statAssignmentObservationRequired)
    result={...result,status:'observation-boundary',knownPrefix:true,reasons:[...(result.reasons||[]),'stat-assignment-extra-resources-require-observation']};
  if(result.nextState?.flags?.deityPrimaryObservationRequired)
    result={...result,status:'observation-boundary',knownPrefix:true,reasons:[...(result.reasons||[]),'deity-primary-extra-resources-require-observation']};
  if(handKeyword.status==='bound'&&result.nextState?.flags?.handKeywordObservationRequired)
    result={...result,status:'observation-boundary',knownPrefix:true,
      reasons:[...(result.reasons||[]),'hand-keyword-secondary-retention-and-resource-observation']};
  // Conditional future payouts remain unrealized in primarySpellSource; they
  // do not interrupt the known current cast or remove its other boundaries.
  if(!options.primaryOnly&&primary.source?.currentTierQuality?.known===false&&result.nextState)result={...result,status:'observation-boundary',knownPrefix:true,
    reasons:[...(result.reasons||[]),'current-tier-spell-quality-unobserved']};
  if((!options.primaryOnly||options.generatedCast?.castSource==='trinket')&&options.generatedCast&&primary.source?.qualityKnown===false&&result.nextState)result={...result,status:'observation-boundary',knownPrefix:true,
    reasons:[...(result.reasons||[]),'generated-tavern-spell-quality-unobserved']};
  return primary.status==='bound'?{...result,primarySpellSource:primary.source}:primary.status==='legacy-unbound'
    ?{...result,forecastScope:'legacy-arithmetic-only',executionStatus:'unverified'}:result;
}

function forecastSpellWithBoardTriggers(draft,effect,targetId,cardFor=()=>null,spell=null,options={}){
 return require('./wandering-spell-link').augment(draft,effect,targetId,cardFor,spell,options,forecastUnlinkedSpellWithBoardTriggers);
}
function shopGrowthExpectation(forecast) {
  const events=(forecast?.events||[]).filter(e=>e.kind==='permanent-shop-stats'&&e.trigger==='azerite-tavern-cast');
  const recipients=new Map();
  for(const event of events){
    const key=event.targetId+'/'+event.targetCardId,prior=recipients.get(key);
    recipients.set(key,{entityId:event.targetId,cardId:event.targetCardId,
      attack:(prior?.attack??0)+event.attack,health:(prior?.health??0)+event.health});
  }
  return recipients.size?{recipients:[...recipients.values()]}:null;
}

function spellGrowthExpectation(forecast) {
  const sources = (forecast?.events || []).filter(e => e.trigger === 'mindflayer-tavern-cast'
    || e.trigger === 'terror-tavern-cast' && e.targetId === e.sourceEntityId)
    .map(e => ({ entityId: e.sourceEntityId, cardId: e.sourceCardId, attack: e.attack, health: e.health,
      totalAttack: forecast.events.filter(other => other.targetId === e.targetId && other.kind === 'permanent-stats')
        .reduce((n, other) => n + other.attack, 0) + forecast.events.filter(other => ['permanent-board-attack','permanent-board-stats'].includes(other.kind))
        .reduce((n, other) => n + other.attackEach, 0),
      totalHealth: forecast.events.filter(other => other.targetId === e.targetId && other.kind === 'permanent-stats')
        .reduce((n, other) => n + other.health, 0)+forecast.events.filter(other=>other.kind==='permanent-board-stats').reduce((n,e)=>n+(e.healthEach||0),0) }));
  const events = (forecast?.events || []).filter(e => e.kind === 'permanent-deity-stats');
  if (!sources.length || !events.length) return null;
  const recipients = [...new Map((forecast.events || []).filter(e => e.trigger === 'terror-tavern-cast')
    .map(e => [e.targetId, { entityId: e.targetId, cardId: e.targetCardId,
      attack: forecast.events.filter(other => other.kind === 'permanent-stats' && other.targetId === e.targetId
        && ['terror-tavern-cast','mindflayer-tavern-cast'].includes(other.trigger)).reduce((n,other)=>n+other.attack,0),
      health: forecast.events.filter(other => other.kind === 'permanent-stats' && other.targetId === e.targetId
        && ['terror-tavern-cast','mindflayer-tavern-cast'].includes(other.trigger)).reduce((n,other)=>n+other.health,0),
      totalAttack: forecast.events.filter(other => other.kind === 'permanent-stats' && other.targetId === e.targetId)
        .reduce((n, other) => n + other.attack, 0) + forecast.events.filter(other => ['permanent-board-attack','permanent-board-stats'].includes(other.kind))
        .reduce((n, other) => n + other.attackEach, 0),
      totalHealth: forecast.events.filter(other => other.kind === 'permanent-stats' && other.targetId === e.targetId)
        .reduce((n, other) => n + other.health, 0)+forecast.events.filter(other=>other.kind==='permanent-board-stats').reduce((n,e)=>n+(e.healthEach||0),0) }])).values()];
  return { sources, ...(recipients.length ? { recipients } : {}), deity: { playerEntityId: events[0].playerEntityId,
    attack: events.reduce((n, e) => n + e.attack, 0), health: events.reduce((n, e) => n + e.health, 0) } };
}

function applyKnownTransition(state, action) {
  if (!state || !action || !Number.isFinite(state.gold) || state.gold < 0)
    return { status: 'invalid', reasons: ['state-or-gold-invalid'] };
  if (!Number.isFinite(action.cost) || action.cost < 0)
    return { status: 'unsupported', reasons: ['action-cost-unobserved'] };
  if(action.kind==='buy'&&_reqHealthPurchase().currency(state.shop?.find(e=>(e.id??e.entityId)===action.entityId))!=='gold')
    return {status:'unsupported',reasons:['health-purchase-requires-typed-candidate-resource-contract']};
  // Check the peak funding requirement before crediting any later refund.
  if (state.gold < action.cost)
    return { status: 'invalid', reasons: ['cannot-pay-upfront-cost'] };
  const refund = action.refund ?? 0;
  if (!Number.isFinite(refund) || refund < 0)
    return { status: 'invalid', reasons: ['refund-invalid'] };
  const paid = { ...state, gold: state.gold - action.cost + refund };
  if (action.kind === 'refresh')
    return { status: 'observation-boundary', nextState: paid,
      events: [{ kind: 'gold', delta: -action.cost + refund }],
      reasons: ['new-shop-unknown'] };
  if (action.kind === 'techUp') {
    if (!Number.isInteger(state.tier) || state.tier < 1)
      return { status: 'invalid', reasons: ['tavern-tier-unknown'] };
    return { status: 'deterministic', nextState: { ...paid, tier: state.tier + 1 },
      events: [{ kind: 'gold', delta: -action.cost + refund },
        { kind: 'tavern-tier', from: state.tier, to: state.tier + 1 }] };
  }
  if (action.kind === 'buy') {
    const index = (state.shop || []).findIndex(card => (card.id ?? card.entityId) === action.entityId);
    if (index < 0) return { status: 'invalid', reasons: ['shop-entity-missing'] };
    if ((state.hand || []).length >= (state.handMax ?? 10))
      return { status: 'invalid', reasons: ['hand-full'] };
    const shop = state.shop.slice(), [card] = shop.splice(index, 1);
    return { status: 'observation-boundary', nextState: { ...paid,
      hand: [...(state.hand || []), card], shop },
    events: [{ kind: 'gold', delta: -action.cost + refund },
      { kind: 'move-card', cardId: card.cardId, entityId: action.entityId,
        from: 'shop', to: 'hand' }], reasons: ['purchase-triggers-not-modeled'] };
  }
  if (action.kind === 'sell') {
    const index = (state.board || []).findIndex(card => (card.id ?? card.entityId) === action.entityId);
    if (index < 0) return { status: 'invalid', reasons: ['board-entity-missing'] };
    if (!Number.isFinite(action.goldGain) || action.goldGain < 0)
      return { status: 'unsupported', reasons: ['sale-gain-unobserved'] };
    const board = state.board.slice(), [card] = board.splice(index, 1);
    return { status: 'observation-boundary', nextState: { ...paid,
      gold: paid.gold + action.goldGain, board },
    events: [{ kind: 'gold', delta: -action.cost + refund + action.goldGain },
      { kind: 'remove-card', cardId: card.cardId, entityId: action.entityId }],
    reasons: ['sale-triggers-not-modeled'] };
  }
  if (action.kind === 'play' && action.effect && action.target != null) {
    if (action.allTriggersModeled !== true)
      return { status: 'unsupported', reasons: ['spell-triggers-unmodeled'] };
    const index = (state.hand || []).findIndex(card => (card.id ?? card.entityId) === action.entityId);
    if (index < 0) return { status: 'invalid', reasons: ['hand-entity-missing'] };
    const result = forecastTargetedSpell(paid, action.effect, action.target);
    if (result.status !== 'deterministic') return result;
    const hand = state.hand.slice(); hand.splice(index, 1);
    return { ...result, nextState: { ...result.nextState, hand },
      events: [...result.events, { kind: 'consume-card', entityId: action.entityId }] };
  }
  return { status: 'unsupported', reasons: ['action-transition-unmodeled'] };
}

module.exports = { forecastTargetedSpell, forecastSpellWithBoardTriggers, spellGrowthExpectation, shopGrowthExpectation, applyKnownTransition,advanceTavernCastHistory };


// Candidate adapters and search share this single transition path. Strict
// semantics are opt-in; the legacy arithmetic remains byte-for-byte comparable.
function physicalPrefixFits(node,candidate,{boardMax=node.boardMax,handMax=node.handMax}={}){
 return node.board.filter(e=>e.id!==candidate.removeBoard).length+(candidate.addBoard?1:0)<=boardMax
  &&node.hand.filter(e=>e.id!==candidate.handEntity).length+[].concat(candidate.addHand||[]).length<=handMax;
}
module.exports.physicalPrefixFits=physicalPrefixFits;
const NODE_OBSERVATION_FLAGS=[
 [['heroDestroyObservationRequired'],'HERO_DESTROY_EFFECTS_REQUIRE_FRESH_OBSERVATION'],
 [['tombPlayDeathObservationRequired'],'TOMB_PLAY_DEATH_EFFECTS_REQUIRE_FRESH_OBSERVATION'],
 [['linkedUseObservationRequired'],'LINKED_USE_REQUIRES_OBSERVATION'],
 [['boardEntryObservationRequired'],'BOARD_ENTRY_REQUIRES_OBSERVATION'],
 [['knownSpellPayoutObservationRequired'],'KNOWN_SPELL_PAYOUT_REQUIRES_OBSERVATION'],
 [['consumeFloorObservationRequired'],'CONSUME_FLOOR_REQUIRES_OBSERVATION'],
 [['aberrationPayoutObservationRequired'],'ABERRATION_PAYOUT_REQUIRES_OBSERVATION'],
 [['bountyPayoutObservationRequired'],'BOUNTY_PAYOUT_REQUIRES_OBSERVATION'],
 [['chestPayoutObservationRequired'],'CHEST_PAYOUT_REQUIRES_OBSERVATION'],
 [['minionAcquisitionReceiptRequired'],'MINION_ACQUISITION_REQUIRES_OBSERVATION'],
 [['healthPurchaseObservationRequired'],'HEALTH_PURCHASE_REQUIRES_OBSERVATION'],
 [['healthRefreshObservationRequired'],'HEALTH_REFRESH_REQUIRES_OBSERVATION'],
 [['demonDiscoveryObservationRequired','demonPlayGrowthObservationRequired','weaverPlayGrowthObservationRequired','allianceBannerObservationRequired'],'DEMON_OR_BANNER_REQUIRES_OBSERVATION'],
 // Do not allow a legacy caller which ignores transition.status to chain
 // actions behind an incomplete automatic trigger. Fresh snapshots clear
 // this forecast-only flag; toggling the feature cannot resolve an old one.
 [['automaticTriggerObservationRequired'],'AUTOMATIC_TRIGGER_REQUIRES_OBSERVATION'],
 [['spendTrinketObservationRequired'],'SPEND_TRINKET_REQUIRES_OBSERVATION'],
 [['summonTrinketObservationRequired'],'SUMMON_TRINKET_REQUIRES_OBSERVATION'],
 [['playedCardGrowthObservationRequired'],'PLAYED_CARD_GROWTH_REQUIRES_OBSERVATION'],
 [['battlecryHistoryObservationRequired'],'BATTLECRY_HISTORY_REQUIRES_OBSERVATION'],
 [['discardTrinketObservationRequired','handOrderObservationRequired'],'DISCARD_REWARD_REQUIRES_OBSERVATION'],
 [['guideSpellObservationRequired'],'GUIDE_SPELL_REQUIRES_OBSERVATION'],
 [['protectedHandSpawnObservationRequired'],'PROTECTED_HAND_SPAWN_REQUIRES_OBSERVATION'],
 [['resourceGrowthObservationRequired'],'RESOURCE_CALLBACK_REQUIRES_OBSERVATION'],
 [['derylHatSaleObservationRequired'],'DERYL_HAT_RECIPIENT_REQUIRES_OBSERVATION'],
 [['questSaleShopGrowthObservationRequired'],'QUEST_SALE_SHOP_GROWTH_REQUIRES_OBSERVATION'],
 [['questPurchaseGrowthObservationRequired'],'QUEST_PURCHASE_GROWTH_REQUIRES_OBSERVATION'],
];
function pendingNodeObservationReason(flags){
 if(!flags)return null;
 for(const [keys,reason]of NODE_OBSERVATION_FLAGS)if(keys.some(key=>flags[key]))return reason;
 return null;
}
function applyCandidateTransition(node,candidate,{strict=false,boardMax=7,handMax=10,
 yearAutomaticTriggerBoundaries=true,yearAutomaticCounterModel=true,yearSpendTrinketModel=true,yearPlayedCardGrowthModel=true,yearBattlecryHistoryModel=true,cards=null,forecastBudget=null,sharedLiveCache=null}={}){
 const reject=(status,reason)=>({status,reasons:[reason]});
 const expired=()=>forecastBudget&&forecastBudget.now('transition.current-budget')>=forecastBudget.deadline;
 if(expired())return reject('unsupported','admissible-time-budget');
 const transitionOptions={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget,sharedLiveCache};
 if(candidate.action?.cardId==='BG28_888'&&_reqTribalPrimarySpells().needsSubset(node,candidate))
  return _reqTribalPrimarySpells().complete(node,candidate,transitionOptions,applyCandidateTransition);
 if(_reqFourFriendlySpell().needsSubset(node,candidate))
  return _reqFourFriendlySpell().complete(node,candidate,transitionOptions,applyCandidateTransition);
 if(_reqHandGemStrength().needsNative(node,candidate))
  return _reqHandGemStrength().complete(node,candidate,transitionOptions,applyCandidateTransition);
 if(require('./quilboar-cycle').needsNative(node,candidate))
  return require('./quilboar-cycle').complete(node,candidate,transitionOptions,applyCandidateTransition);
 if(candidate.action?.spellSaleExpected&&!candidate.spellSaleDelegated)
  return require('./spell-sale-resource').transition(node,candidate,transitionOptions,applyCandidateTransition);
 if(candidate.recruitDeathSpellNative&&!candidate.recruitDeathSpellApplied)
  return require('./butchering').transition(node,candidate,transitionOptions,applyCandidateTransition);
 if(candidate.action?.mawCasterExpected&&!candidate.mawCasterBound)
  return require('./undead-sacrifice-models').mawCaster.transition(node,candidate,transitionOptions,applyCandidateTransition);
 if(candidate.action?.graverobberExpected&&!candidate.graverobberBound)
  return require('./graverobber').transition(node,candidate,transitionOptions,applyCandidateTransition);
 if(candidate.heroDestroyNative&&!candidate._heroDestroyNativeApplied)
  return require('./hero-choice-opener').transitionDestroyed(node,candidate,transitionOptions,applyCandidateTransition);
 const pendingNodeReason=pendingNodeObservationReason(node.flags);
 if(pendingNodeReason)return reject('unsupported',pendingNodeReason);
 if(candidate.candidateForState){
  const bound=candidate.candidateForState(node,{forecastBudget});
  if(!bound){
   if(expired())return reject('unsupported','admissible-time-budget');
   const unresolved=candidate.unresolvedReasonsForState?.(node,{forecastBudget});
   if(unresolved?.reasons?.includes('admissible-time-budget'))return reject('unsupported','admissible-time-budget');
   if(unresolved?.reasons?.length)return {status:unresolved.status||'unsupported',nextState:null,events:[],reasons:unresolved.reasons};
   return reject('illegal','DEFERRED_CURRENT_PRIMARY_UNAVAILABLE');
  }
  const outerValidate=candidate.validate,merged=outerValidate&&!outerValidate.deferredDefault&&outerValidate!==bound.validate
   ?{...bound,validate:n=>outerValidate(n)&&(!bound.validate||bound.validate(n))}:bound;
  return applyCandidateTransition(node,merged,transitionOptions);
 }
 if(candidate.action?.kind==='play'&&!candidate.tombDeathBound){
  const tomb=require('./tomb-turning'),expected=tomb.binding(node,candidate.action.entityId);
  if(expected){
   if(candidate.tombDeathUnsupported||!candidate.addBoard)return reject('unsupported','TOMB_PLAY_DEATH_INHERITANCE_UNOBSERVED');
   const bound={...candidate,tombDeathBound:true,action:{...candidate.action,playDeathExpected:expected}},
    base=applyCandidateTransition(node,bound,transitionOptions);
   return tomb.complete(node,bound,base,transitionOptions);
  }
 }
 const ownedRefillPlay=node.ownedRefillPrefix&&require('./observed-refill').ownedSpellPrefix(node.ownedRefillPrefix)
  &&candidate.action.kind==='play'
  &&candidate.addBoard&&node.ownedRefillPrefix.ownedContinuationEntityIds.includes(candidate.action.entityId)
  &&node.hand.some(e=>e.id===candidate.action.entityId&&e.cardId===candidate.addBoard.cardId&&!e.projectionOnly);
 const purchasedBodyPlay=require('./purchase-trinket-resources').purchasedBodyContinuation(node,candidate,cards);
 if(node.flags?.conditionedOpportunityObservationRequired?.entries.some(_reqHeroResourcePlan().opportunityNeedsObservation)&&!ownedRefillPlay&&!purchasedBodyPlay)return reject('unsupported','CONDITIONED_OPPORTUNITY_REQUIRES_OBSERVATION');
 const validateHealthRefresh=(node,action,cards)=>{
  const q=action.healthRefreshExpected,e=node.refreshEntity;
  const quote=_reqRefreshQuote().inspect({...node,cardFor:id=>cards?.getCard?.(id,false)});
  if(!q&&(e?.tags?.CARD_ALTERNATE_COST!==1||quote.currency==='gold'))return {allowed:true,paid:false,quote};
  const reject=reason=>({allowed:false,reason});
  if(node.steps?.length)return reject('HEALTH_REFRESH_REQUIRES_CURRENT_OBSERVATION');
  if(q?.schema!=='health-refresh/v1'||!q.allowed||q.paid!==true||q.goldCost!==0||q.buttonId!==action.entityId
   ||!e||e.id!==action.entityId||action.cardId!=null&&action.cardId!==e.cardId)return reject('HEALTH_REFRESH_RESOURCE_UNVERIFIED');
  const current=require('./health-cost').refreshResourceCheck({brain:{card:id=>cards?.getCard?.(id)},ctx:{...node,round:node.purchaseResources?.round},
   state:{gameId:node.gameId,turn:node.turn,phase:node.phase,entities:new Map([[e.id,e]])},action});
  const keys=['gameId','turn','phase','owner','heroId','heroCardId','rawHealth','armor','price','goldCost','buttonId','buttonCardId'];
  const counters=x=>JSON.stringify((x.sources||[]).map(s=>[s.entityId,s.cardId,s.owner,s.dbfId,s.remaining,s.limit]).sort((a,b)=>a[0]-b[0]));
  if(!current.allowed||!current.paid||!current.heroId||current.quote?.currency!=='health'
   ||keys.some(k=>current[k]!==q[k])||counters(current)!==counters(q)
   ||!_modUtil.isDeepStrictEqual(current.soulRewind,q.soulRewind)
   ||!_modUtil.isDeepStrictEqual(current.ashenRewind,q.ashenRewind))return reject('HEALTH_REFRESH_RESOURCE_UNVERIFIED');
  return current;
 };
 const healthRefresh=candidate.action.kind==='refresh'?validateHealthRefresh(node,candidate.action,cards):{allowed:true};
 if(!healthRefresh.allowed)return reject('unsupported',healthRefresh.reason);
 if(healthRefresh.paid&&candidate.cost!==0)return reject('unsupported','HEALTH_REFRESH_GOLD_COST_CONTRADICTION');
 if(candidate.action.kind==='buy'){
  candidate=require('./season15/future-fighter-price').bindPurchase(node,candidate);
  if(!candidate)return reject('unsupported','SEASON15_PURCHASE_REQUIRES_NEW_QUOTE');
  candidate=require('./hero-damage-discount').bindPurchase(node,candidate);
  if(!candidate)return reject('unsupported','TAVERN_SPELL_PRICE_AFTER_DISCOUNT_UNKNOWN');
  candidate=require('./free-purchase-aura').bindPurchase(node,candidate);
  if(!candidate)return reject('unsupported','FREE_PURCHASE_RESTORED_PRICE_UNOBSERVED');
  if(candidate.purchaseRefundForState){
   const refund=candidate.purchaseRefundForState(node,candidate.cost);
   candidate={...candidate,gainGold:refund.expected?.refund??0,cappedHeroPurchaseRefund:!!refund.expected,
    ...(refund.pending?{terminal:true,modelBoundary:candidate.modelBoundary??'purchase-refund-awaits-current-observation'}:{})};
  }
 }
 const healthPurchase=candidate.action.kind==='buy'?_reqHealthPurchase().validatePrefix(node,candidate.action,cards):{allowed:true};
 if(!healthPurchase.allowed)return reject('unsupported',healthPurchase.reason);
 if(healthPurchase.currency==='health'&&candidate.cost!==0)return reject('unsupported','HEALTH_PURCHASE_GOLD_COST_CONTRADICTION');
 if(node.flags?.purchaseTrinketObservationRequired&&!purchasedBodyPlay)
  return reject('unsupported','PURCHASE_TRINKET_REQUIRES_OBSERVATION');
 if(candidate.action.kind==='refresh'&&node.flags?.refreshQuoteObservationRequired)
  return reject('unsupported','free-refresh-requires-fresh-client-quote');
 if(strict){boardMax=node.boardMax;handMax=node.handMax;if(!Number.isInteger(boardMax)||!Number.isInteger(handMax))return reject('unsupported','CAPACITY_RULE_UNKNOWN');}
 if(!Number.isFinite(node.gold)||!Number.isFinite(candidate.cost)||candidate.cost<0||candidate.cost>node.gold)return reject('illegal','INSUFFICIENT_GOLD_PREFIX');
 if(candidate.gainGold!=null&&(!Number.isFinite(candidate.gainGold)||candidate.gainGold<0))return reject('unsupported','REFUND_UNKNOWN');
 if(candidate.shopEntity!=null&&!node.shop.some(e=>e.id===candidate.shopEntity))return reject('illegal','SHOP_ENTITY_MISSING');
 if(candidate.handEntity!=null&&!node.hand.some(e=>e.id===candidate.handEntity))return reject('illegal','HAND_ENTITY_MISSING');
 if(candidate.removeBoard!=null&&!node.board.some(e=>e.id===candidate.removeBoard))return reject('illegal','BOARD_ENTITY_MISSING');
 // Resolve physical occupancy before native forecasts and callbacks. Effects
 // cannot make an over-capacity input legal after it has already been played.
 if(strict&&!physicalPrefixFits(node,candidate,{boardMax,handMax}))return reject('illegal','CAPACITY_PREFIX');
 if(candidate.validate&&!candidate.validate(node))return reject('illegal','PRECONDITION_FAILED');
 if(candidate.action.kind==='buy'&&!candidate.cheapPurchaseGrowthBound&&node.clientBuild===260747){
  const model=_reqQuestGrowthModels().currentCheapPurchaseGrowth(),action=candidate.actionForState?.(node)??candidate.action;
  const expected=model.inspect(node,action,cards);
  if(expected){
   const settled=expected.quote&&expected.quote.price!==candidate.cost
    ?{status:'observation_boundary',reason:'cheap-purchase-forecast-price-changed'}:expected;
   return model.complete(applyCandidateTransition(node,{...candidate,cheapPurchaseGrowthBound:true},transitionOptions),settled,cards);
  }
 }
 if(candidate.action.kind==='sell'&&!candidate.questSaleGrowthBound){
  const model=_reqQuestGrowthModels().saleShopGrowth,expected=model.inspect(node,candidate.action.entityId,cards);
  if(expected)return model.completeTransitions(node,candidate,expected,
   variant=>applyCandidateTransition(node,variant,{strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,
    yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget}),{cards,forecastBudget});
 }
 const resourceBattlecryNative=yearPlayedCardGrowthModel&&candidate.action.kind==='play'
  ?require('./battlecry-resource').nativePlayBinding(node,candidate.actionForState?candidate.actionForState(node,{forecastBudget}):candidate.action,cards):null;
 const gemTransferAction=candidate.action.gemTransferExpected&&candidate.actionForState?candidate.actionForState(node,{forecastBudget}):candidate.action,
  gemTransferNative=gemTransferAction?.kind==='play'&&gemTransferAction.gemTransferExpected?.nativeGems===true
  &&node.hand.some(e=>e.id===candidate.action.entityId&&e.cardId===candidate.action.cardId
   &&e.tags?.CONTROLLER===node.playerId&&e.tags.ZONE==='HAND'&&['SPELL','BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE));
 if(yearPlayedCardGrowthModel&&candidate.action.kind==='play'&&!candidate.playedDragonBound
  &&(resourceBattlecryNative||gemTransferNative||candidate.action.magneticExpected||candidate.action.beastChoiceExpected||_reqPlayedDragonGrowth().hasSource(node,
    candidate.actionForState?candidate.actionForState(node,{forecastBudget}):candidate.action))){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget,sharedLiveCache};
  return _reqPlayedDragonGrowth().complete(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options),null,
   [...require('./board-entry').nativeSources(node,candidate,cards),...require('./economy-investment').goldSpentGrowth.nativeSources(node,candidate,cards),
    ...(gemTransferNative?[{family:'gem-transfer-native-stats',entityId:candidate.action.entityId,cardId:candidate.action.cardId},
      ...['TavernSpellsCastThisGame','TavernSpellsCastThisTurn'].filter(key=>Number.isSafeInteger(_reqGlobalInfoState().select(node)?.[key]))
       .map(globalKey=>({family:'physical-entry-history',entityId:candidate.action.entityId,cardId:candidate.action.cardId,globalKey}))]:[]),
    ...(resourceBattlecryNative?[{family:'resource-battlecry-native-arrival',entityId:resourceBattlecryNative.sourceEntityId,cardId:resourceBattlecryNative.sourceCardId}]:[])]);
 }
 if(candidate.action.kind==='buy'&&!candidate.questPurchaseGrowthBound){
  const model=_reqQuestGrowthModels().purchaseBoardGrowth,action=candidate.actionForState?.(node)??candidate.action,
   expected=model.inspect(node,action,candidate.cost,cards);
  if(expected)return model.completeTransitions(node,candidate,expected,
   variant=>applyCandidateTransition(node,variant,{strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,
    yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget}),{cards,forecastBudget});
 }
 if(candidate.action.kind==='buy'&&!candidate.purchaseGrowthOutcomeBound){
  const expected=(candidate.actionForState?.(node)??candidate.action).purchaseGrowthExpected;
  if(expected?.outcomes)return require('./purchase-growth').completeTransitions(node,candidate,expected,
   variant=>applyCandidateTransition(node,variant,{strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,
    yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget}),forecastBudget);
 }
 if(candidate.sharkSale&&!candidate.sharkRandom){
  return require('./shark-sale').completeTransitions(node,candidate,variant=>applyCandidateTransition(node,variant,
   {strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,
    yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget}),{forecastBudget,cards,
     settings:[strict,boardMax,handMax,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,
      yearPlayedCardGrowthModel,yearBattlecryHistoryModel]});
 }
 if(candidate.findThirdSource&&!candidate.findThirdChoice){
  const set=require('./find-third-copy').forecastChoices(node,candidate,cards);
  if(set.status==='modeled'){
   const variants=set.forecasts.map((f,index)=>applyCandidateTransition(node,{...candidate,
    findThirdChoice:f.expected.source.cardId,findThirdOutcome:index,findThirdForecast:f,findThirdForecastInput:node,
    handResourceOptionSource:undefined,utility:0},
    {strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,
     yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel}));
   if(variants.every(r=>r.status==='observation_boundary'&&r.findThirdProjection&&!r.admissibleOutcomes)){
    if(variants.length===1)return variants[0];
    const receipts=variants.flatMap(r=>r.resourceGrowthExpected?.outcomeReceipts
     ??(r.resourceGrowthExpected?[r.resourceGrowthExpected]:[]));
    return {...variants[0],...(receipts.length?{resourceGrowthExpected:{...receipts[0],outcomeReceipts:receipts}}:{}),
     findThirdProjection:{scope:'current-third-copy-pairs',actualGainConfirmed:false,
     cardIds:set.expected.eligiblePairs.map(p=>p.cardId)},admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,
     terminalObservation:true,expectedCount:variants.length,outcomes:variants.map(r=>r.nextState),
     source:{scope:'current-third-copy-pairs',cardIds:set.expected.eligiblePairs.map(p=>p.cardId)}}};
   }
  }
 }
 if(!candidate.consumeOutcomeBound&&(candidate.action.consumeActivationExpected
   ||candidate.action.targetBuffExpected?.scope==='fixed-SDK-target-guaranteed-floor'
    &&candidate.action.targetBuffExpected.selection==='admissible-not-probabilistic')
  &&(candidate.action.consumeActivationExpected?.paymentJoin?.variableArrivalCount&&!candidate.consumeOutcomeChoice
    ||(candidate.action.consumeActivationExpected??candidate.action.targetBuffExpected).selection==='admissible-not-probabilistic')){
  return require('./consume-activation').completeTransitions(node,candidate,variant=>applyCandidateTransition(node,variant,
   {strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,
    yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget}),forecastBudget)
   ??reject('unsupported','CONSUME_COMPLETE_TRANSITION_UNAVAILABLE');
 }
 if(candidate.action.kind==='activate'&&candidate.action.tavernStealExpected&&!candidate.tavernStealOrder){
  return _reqTavernSteal().completeTransitions(node,candidate,variant=>applyCandidateTransition(node,variant,
   {strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,
    yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel}))
   ??reject('unsupported','TAVERN_STEAL_COMPLETE_TRANSITION_UNAVAILABLE');
 }
 const spendModel=require('./spend-trinket-model');
 const spellbook=yearSpendTrinketModel&&!candidate.spendSpellbookBound
  ?spendModel.inspectSpellbook(node,candidate,{cards}):null;
 if(spellbook?.status==='bound'&&spellbook.triggered){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,
   yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget};
  return spendModel.completeSpellbook(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options));
 }
 const spending=spendModel.inspectSpendTrinket(node,candidate,{cards,enabled:yearSpendTrinketModel});
 if(!candidate.tribalNativeBound&&(candidate.action.tribalBattlecryReplayExpected?.battlecry.randomNative||candidate.nativeTribalPrimary)){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget};
  return require('./tribal-battlecry-replay').completeNative(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options),spending);
 }
 if(!candidate.activationNativeBound&&candidate.action.kind==='heroPower'&&candidate.action.cardId==='TB_BaconShop_HP_049'){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget};
  return _reqTavernSteal().completeLichNative(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options),spending);
 }
 if(!candidate.activationNativeBound&&require('./activation-model').nativeStatAction(node,candidate.action)){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget};
  return require('./activation-model').completeNative(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options),spending);
 }
 if(spending.expected?.triggered&&spending.recipients.length&&!candidate.spendNativeBound){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget};
  return spendModel.complete(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options),spending);
 }
 const playModel=require('./played-card-growth-model');
 const playGrowth=playModel.inspectPlayedCardGrowth(node,candidate,{cards,enabled:yearPlayedCardGrowthModel});
 const demonModel=require('./demon-play-growth');
 const demonGrowth=demonModel.inspectDemonPlayGrowth(node,candidate,{cards});
 const weaverModel=_reqWeaverPlayGrowth();
 const weaverGrowth=weaverModel.inspect(node,candidate,cards),nativeWeaver=!!weaverGrowth.payment&&!weaverGrowth.discoveryDamage&&weaverModel.nativeAvailable(cards),
  boardEntrySources=[...require('./board-entry').nativeSources(node,candidate,cards),
   ...require('./played-resource-growth').nativeSources(node,candidate,cards),
   ...playGrowth.sources.filter(require('./season15/outpourer-invocation').isSource)],
  goldSpendSources=_reqEconomyInvestment().goldSpentGrowth.nativeSources(node,candidate,cards),
  nativePlaySources=yearPlayedCardGrowthModel?playModel.nativeStatSources(playGrowth):[],
  legacyPlayStatOnly=nativePlaySources.length>0&&nativePlaySources.every(p=>!p.family)
   &&(!require('./spell-runtime-context').stamp(node)||!require('../engine/adapters/engine-retention-stats-adapter').supportsRecruit(_reqSdkEndTurn().sdk().engine,cards));
 if(!candidate.playedDragonBound&&(candidate.action.kind==='play'&&(nativePlaySources.length>0&&!legacyPlayStatOnly||demonGrowth.nativeConsume||nativeWeaver||boardEntrySources.length)||goldSpendSources.length)){
  const options={strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget,sharedLiveCache};
  const ashenShop=nativeWeaver&&(weaverGrowth.shopGrowth?.attack||weaverGrowth.shopGrowth?.health)
   ?weaverModel.currentAshenShopRecipients(node).map(e=>e.id):[];
  return _reqPlayedDragonGrowth().complete(node,candidate,options,(parent,bound)=>applyCandidateTransition(parent,bound,options),playGrowth,
   [...(demonGrowth.nativeConsume?demonGrowth.sources:[]),
    ...(nativeWeaver?weaverGrowth.sources.map((s,index)=>({...s,family:'played-weaver-native',
     ...(index===0&&ashenShop.length?{shopRecipients:ashenShop}:{})})):[]),...boardEntrySources,...goldSpendSources]);
 }
 const historyModel=require('./battlecry-history-model');
 const historyGrowth=historyModel.inspectBattlecryHistory(node,candidate,{cards,enabled:yearBattlecryHistoryModel});
 let automaticBoundary=_reqAutomaticTriggerModel().candidateObservationBoundary(node,candidate,
  {enabled:yearAutomaticTriggerBoundaries,cards});
 const newWrecker=candidate.action?.kind==='play'&&(node.hand||[]).some(e=>
  e.id===candidate.action.entityId&&['BG36_851','BG36_851_G'].includes(e.cardId));
 const automatic=yearAutomaticTriggerBoundaries&&yearAutomaticCounterModel&&(automaticBoundary||newWrecker)
  ?_reqAutomaticTriggerModel().inspectAutomaticTriggers(node,candidate,{cards}):null;
 // A fully bound, non-triggering counter update refines just this guard. Any
 // other terminal effect remains terminal; uncertain variants retain the old
 // observation requirement and never borrow a printed countdown.
 if(automatic?.status==='known')automaticBoundary=null;
 else if(automatic&&!automaticBoundary&&(automatic.missingFacts.length||automatic.obligations.length))
  automaticBoundary={reason:'automatic-trigger-model-requires-fresh-state',sources:automatic.sources,
   unmodeled:[...automatic.missingFacts,...automatic.obligations.flatMap(o=>o.unknown||[])]};
 let board=node.board.filter(e=>e.id!==candidate.removeBoard),hand=node.hand.filter(e=>e.id!==candidate.handEntity);
 const live=(list,id,fallback)=>list.find(e=>e.id===id)||fallback;
 if(candidate.addBoard){const e=candidate.handEntity===candidate.addBoard.id?live(node.hand,candidate.addBoard.id,candidate.addBoard):candidate.addBoard;
  const position=Number.isInteger(candidate.action?.position)&&candidate.action.position>=0?Math.min(board.length,candidate.action.position):board.length;
  // The hand observation can carry known damage through its live view alone.
  // Materialize that value for the same body before its projected zone changes.
  const damage=e.tags?.ZONE==='HAND'&&e.tags.CARDTYPE==='MINION'&&candidate.action.kind==='play'
   &&e.id===candidate.handEntity&&e.tags.DAMAGE==null?require('./minion-copy').currentDamage(e):null;
  board.splice(position,0,e.tags?{...e,tags:{...e.tags,ZONE:'PLAY',...(damage!=null?{DAMAGE:damage}:{})}}:e);}
 // The projected array owns placement order after a sale/deployment. Hand
 // positions and retained pre-sale positions are not future board positions.
 if(candidate.addBoard||candidate.removeBoard!=null)board=board.map((e,i)=>
  e.tags?{...e,tags:{...e.tags,ZONE_POSITION:i+1}}:e);
 const acquisitionUndeadLayers=[];
 for(const added of [].concat(candidate.addHand||[])){
  const acquired=candidate.shopEntity===added.id?live(node.shop,added.id,added):added;
  // A forecast purchase changes zone and ownership as well as occupancy.
  // Keeping Bob's PLAY/controller tags prevented owned-hand effect models
  // from comparing a known buy -> play -> sell cycle.
  const owned=candidate.shopEntity===added.id&&acquired.tags
   ?require('./tavern-spell-purchase').projectOwnedShopCard(acquired,node.playerId):acquired;
  if(candidate.action.kind==='buy'&&candidate.shopEntity===added.id&&owned.tags?.CARDTYPE==='MINION'&&(Number.isSafeInteger(node.playerId)&&(strict||cards)||node.undeadPlayerBonus)){
   const undead=require('./undead-player-bonus'),cardFor=id=>cards?.getCard?.(id,false),
    layer=undead.layerFor(owned,node,cardFor),included=undead.observedShopLayer(acquired,node,layer,cardFor);
   acquisitionUndeadLayers.push({entityId:owned.id,cardId:owned.cardId,...layer});
   // Keep the quote intact. Apply its shop-to-hand health change before
   // adding the player's ownership aura.
   owned.tags.HEALTH-=_reqWeaverPlayGrowth().ashenPurchaseHealthLoss(acquired,node);
   const rewindGrowth=healthPurchase.ashenRewind?.shopGrowth;
   if(rewindGrowth){
    owned.tags.ATK+=rewindGrowth.attack;
    owned.tags.HEALTH+=rewindGrowth.health-rewindGrowth.attack;
   }
   if(layer.status==='known'){
    owned.tags.ATK+=layer.attack-(included?.attack??0);
    if(undead.knownHealth(layer))owned.tags.HEALTH+=layer.health-(included?.health??0);
    owned.currentUndeadPlayerBonus={schemaVersion:1,status:'bound',attack:layer.attack,health:layer.health,scope:'current-own-player-aura'};
   }
   const history=require('../data/history-self-scaling');
   if(history.painPromoters.has(owned.cardId)){
    const count=require('./global-info-state').select(node)?.HeroDamageTakenThisGame;
    const carried=history.observedAppliedLayer(acquired,node.playerId,count,cards,{zone:'PLAY',controller:node.botPlayerId});
    if(carried)owned.currentHistorySelfScalingLayer=carried;
   }
  }
  hand.push(candidate.action.kind==='buy'&&candidate.shopEntity===added.id
   ?require('./elemental-turn-progress').projectAcquiredLand(owned,node):owned);
 }
 const {cloneSharingLive,makeSearchState}=require('./state-semantics');
 // Preserve read-only live/tagSources references in both strict and non-strict
 // transitions while isolating all projected arrays, tags, flags and events.
 const shared={gold:node.gold-candidate.cost+(candidate.gainGold||0),board:cloneSharingLive(board),hand:cloneSharingLive(hand),
  shop:cloneSharingLive(node.shop.filter(e=>e.id!==candidate.shopEntity)),deity:node.deity==null?null:cloneSharingLive(node.deity),
  flags:cloneSharingLive(node.flags||{}),transitionEvents:node.transitionEvents?.length?cloneSharingLive(node.transitionEvents):[]};
 const draft=strict
  ?{...makeSearchState({...node,board:[],hand:[],shop:[],deity:null,flags:{}},{copyValues:true,shareLiveObservations:true}),...shared}
  :{...require('./planning-state').projectPlayerObservations(node,{shareLiveObservations:true}),...shared};
 if(candidate.cappedHeroPurchaseRefund)
  draft.gold=require('./tempo-plan').goldAfterUpgrade(node.gold,candidate.cost,candidate.gainGold,node.goldCap);
 const goldSpendGrowth=_reqEconomyInvestment().goldSpentGrowth.apply(node,draft,candidate,cards);
 if(goldSpendGrowth.status==='random-branch')return goldSpendGrowth;
 require('./season15/turn-gold-spend').project(node,draft,candidate.cost);
 const ordinarySpendProjection=node.clientBuild===260747&&!healthRefresh.paid&&healthPurchase.currency!=='health'
  ?require('./season15/ordinary-spend-effects').projectGoldSpend(node,draft,candidate,{cards,
   paidGold:_reqEconomyInvestment().goldSpentGrowth.payment(candidate),readRaces:require('../data/current-effective-races').read,
   projectStats:_reqSdkEndTurn().project,cloneSharingLive,plannedAllShop:require('./shop-race-buff-ledger').plannedAllShop}) : null;
 if(healthPurchase.currency!=='health'||healthPurchase.continuationKnown){
  const acquisitionLife=_reqLifePayment().applyPurchaseHealthThreshold(node,draft,candidate,id=>cards?.getCard?.(id,false),
   healthPurchase.currency==='health'?healthPurchase.payment.afterRawHealth:node.rawHealth);
  if(acquisitionLife.status==='observation-boundary')return reject('unsupported',acquisitionLife.reason);
 }
 require('./tribal-battlecry').projectBalladistSpend(node,draft,candidate.cost,id=>cards?.getCard?.(id,false));
 require('./hero-damage-discount').project(node,draft,candidate,cards);
 require('./season15/future-fighter-price').projectPurchase(node,draft,candidate);
 require('./free-purchase-aura').project(node,draft,candidate,cards);
 require('./next-purchase-golden').project(node,draft,candidate,cards);
 const departure=_reqBoardEntry().boardDeparture.prepare(node,draft,candidate);
 if(candidate.spendNativeFirst){
  const applied=spendModel.applySpendTrinketProjection(node,draft,spending,{cards,random:candidate.spendNativeRandom,beforePrimary:true});
  if(applied?.status==='random-branch')return applied;
  if(!applied)return reject('unsupported','SPEND_TRINKET_BASE_EFFECT_CONTRADICTION');
 }
 const departed=_reqBoardEntry().boardDeparture.apply(draft,candidate,departure,cards);
 if(departed?.status==='random-branch')return departed;
 if(departed?.status==='observation-boundary')return reject('unsupported',departed.reason);
 const entered=_reqBoardEntry().apply(node,draft,candidate,cards);
 if(entered?.status==='random-branch')return entered;
 if(entered?.status==='observation-boundary')return reject('unsupported',entered.reason);
 if(candidate.apply||candidate.sharkSale){
  let applied=candidate.apply?.(draft,node);
  if(applied===false)return reject('unsupported','UNMODELED_EFFECT');
  if(candidate.sharkSale)applied=require('./shark-sale').apply(draft,node,candidate.action.entityId,cards,
   {random:candidate.sharkRandom});
  if(applied===false)return reject('unsupported','UNMODELED_EFFECT');
  if(applied?.status==='random-branch')return applied;
  if(applied?.status==='observation-boundary')return reject('unsupported',applied.reason);
 }
 const nativeResource=require('./battlecry-resource').applyNativePlay(node,draft,candidate,cards);
 if(nativeResource?.status==='random-branch')return nativeResource;
 if(nativeResource&&nativeResource.status!=='modeled')return reject('unsupported',nativeResource.reason??nativeResource.reasons?.[0]??'resource-battlecry-native-prefix-unobserved');
 let randomRefreshBattlecry;
 if(candidate.action?.kind==='play'){
  if(['BG34_865','BG34_865_G'].includes(candidate.addBoard?.cardId))
   randomRefreshBattlecry=require('./random-refresh-shop').projectBattlecry(node,draft,candidate,cards);
  const played=node.hand.find(e=>e.id===candidate.action.entityId),
   minion=played?.tags?.CARDTYPE==='MINION',
   wandering=require('./wandering-spell-link'),
   choiceCast=played?.cardId==='BG31_890'&&candidate.quilboarCycle,
   linked=minion?wandering.link(node,played):choiceCast
    ?wandering.choiceCastLink(node,played,id=>cards?.getCard?.(id,false)):null;
  if(linked&&linked.status!=='bound'){
   if(!minion)return reject('unsupported',linked.reason);
   const expected=wandering.deploymentExpected(node,candidate.action,id=>cards?.getCard?.(id,false));
   if(!expected||!_modUtil.isDeepStrictEqual(expected,candidate.action.wanderingDeploymentExpected))
    return reject('unsupported',linked.reason||'LINKED_MINION_GROUP_UNBOUND');
   draft.flags={...draft.flags,linkedUseObservationRequired:true,linkedDeploymentObservation:expected};
  }else if(linked)draft.flags={...draft.flags,linkedDiscardResolution:linked,linkedUseObservationRequired:true};
 }
 const findThirdProjection=require('./find-third-copy').project(node,draft,candidate,cards);
 if(findThirdProjection===false)return reject('unsupported','THIRD_COPY_MERGE_PROJECTION_UNAVAILABLE');
 if(candidate.action?.kind==='techUp'){
  if(!Number.isSafeInteger(node.tier)||node.tier<1)return reject('unsupported','TAVERN_TIER_UNKNOWN');
  // The shared candidate path owns the same primary tier change as the
  // direct transition. Costs were already paid above; unknown upgrade
  // callbacks still stop at observation instead of granting extra income.
  draft.tier=node.tier+1;
  draft.upgradeEntity=null;
 }
 const upgradeDiscount=require('./upgrade-refund').applyDiscount(node,draft,candidate,cards);
 const deferredIncome=require('./deferred-gold-primary').project(node,draft,candidate,cards);
 if(deferredIncome.status==='unsupported')return reject('unsupported',deferredIncome.reason);
 if(deferredIncome.status==='known')candidate={...candidate,deferredGoldPrimaryModeled:true};
 if(candidate.action.freeRefreshExpected?.schema==='free-refresh-battlecry/v1'){
  const granted=_reqRefreshQuote().applyBattlecryGrant(node,draft,candidate,cards);
  if(granted.status!=='known')return reject('unsupported',granted.reason);
  // The body and credit count are known. Only the changed button price awaits observation.
  draft.flags={...draft.flags,refreshQuoteObservationRequired:true};
 }
 const battlecryCandidate=upgradeDiscount.expected||deferredIncome.expected?{...candidate,action:{...candidate.action,
  ...(upgradeDiscount.expected?{upgradeDiscountExpected:upgradeDiscount.expected}:{}),
  ...(deferredIncome.expected?{deferredGoldExpected:deferredIncome.expected}:{})}}:candidate;
 const battlecryCallbacks=projectBattlecryBoardGrowth(node,draft,battlecryCandidate,cards);
 if(battlecryCallbacks?.status==='observation-boundary'&&!automaticBoundary)
  automaticBoundary={reason:battlecryCallbacks.reason,sources:[],unmodeled:[battlecryCallbacks.reason]};
 const saleCounters=require('./sale-reward-counter').project(node,draft,candidate,cards);
 if(saleCounters.status==='unsupported')return reject('unsupported',saleCounters.reason);
 const saleIncome=require('./scheduled-trinket-income').projectSale(node,draft,candidate,cards);
 if(saleIncome.status==='unsupported')return reject('unsupported',saleIncome.reason);
 const saleCombatSummon=require('./combat-summon-hero-power').projectSale(node,draft,candidate,cards);
 if(saleCombatSummon.status==='unsupported')return reject('unsupported',saleCombatSummon.reason);
 const saleEndTurnTrinkets=require('./end-turn-trinket-resources').projectSale(node,draft,candidate,cards);
 if(saleEndTurnTrinkets.status==='unsupported')return reject('unsupported',saleEndTurnTrinkets.reason);
 const purchaseTrinkets=require('./purchase-trinket-resources').project(node,draft,candidate,cards);
 _reqHeroResourcePlan().projectConditionedOpportunity(node,draft,candidate,cards,{triggerBoundary:
  !!automaticBoundary||demonGrowth.status==='observation_boundary'||weaverGrowth.status==='observation_boundary'
   ||playGrowth.status==='observation_boundary'||historyGrowth.status==='observation_boundary'});
 require('./hookfang-discovery').projectGoldenPlay(node,draft,candidate,cards);
 candidate=_reqResourcePaymentJoin().prepare(node,draft,candidate,id=>cards?.getCard?.(id,false));
 const paymentJoin=_reqResourcePaymentJoin().bound(node,candidate.action,id=>cards?.getCard?.(id,false));
 if(paymentJoin?.variablePrimaryCount&&!candidate.paymentAllocationChoice){
  const variants=paymentJoin.allocations.map(allocation=>applyCandidateTransition(node,{...candidate,paymentAllocationChoice:allocation},
   {strict,boardMax,handMax,cards,yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,
    yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget}));
  if(variants.some(r=>!['known','observation_boundary'].includes(r.status)))return reject('unsupported','PRIMARY_PAYMENT_COMPLETE_TRANSITION_UNAVAILABLE');
  const outcomes=variants.flatMap(r=>r.admissibleOutcomes?.outcomes??[r.nextState]),fallback=variants[0],
   receipts=variants.flatMap(r=>r.resourceGrowthExpected?.outcomeReceipts??(r.resourceGrowthExpected?[r.resourceGrowthExpected]:[]));
  return {...fallback,status:'observation_boundary',...(receipts.length?{resourceGrowthExpected:{...receipts[0],
    scope:paymentJoin.scope==='physical-played-resource'?'complete-physical-resource-capacity-outcomes':'complete-known-primary-payment-capacity-outcomes',outcomeReceipts:receipts}}:{}),
   admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
    expectedCount:outcomes.length,outcomes,source:{scope:paymentJoin.scope==='physical-played-resource'?'physical-played-resource-capacity':'known-primary-payment-capacity'}}};
 }
 const primaryPayment=_reqResourcePaymentJoin().projectPrimary(draft,candidate,paymentJoin,{node,cards});
 if(!primaryPayment)
  return reject('unsupported','PRIMARY_PAYMENT_ALLOCATION_UNBOUND');
 if(primaryPayment.status==='random-branch')return primaryPayment;
 if(primaryPayment.status==='observation-boundary'&&!automaticBoundary)
  automaticBoundary={reason:primaryPayment.reason,sources:[],unmodeled:[primaryPayment.reason]};
 const spendBounty=require('./spend-bounty').project(node,draft,candidate,{cards,
  otherOutput:!!automaticBoundary||spending.status==='observation_boundary'});
 if(spendBounty.status==='unsupported')return reject('unsupported',spendBounty.reasons[0]);
 const spendChest=require('./spend-chest').project(node,draft,candidate,{cards,
  otherOutput:!!automaticBoundary||spending.status==='observation_boundary'});
 if(spendChest.status==='unsupported')return reject('unsupported',spendChest.reasons[0]);
 if(spendChest.status==='terminal_outcomes'){
  const variants=[];
  for(const sequence of spendChest.sequences){
   const r=applyCandidateTransition(node,{...candidate,chestSequenceChoice:sequence},{strict,boardMax,handMax,cards,
    yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel});
   if(!['known','observation_boundary'].includes(r.status)||!r.spendChestExpected)
    return reject('unsupported','CHEST_COMPLETE_TRANSITION_UNAVAILABLE');
   variants.push(r);
  }
  const chest=require('./spend-chest'),fallback=[...variants].sort((a,b)=>a.spendChestExpected.arrivals-b.spendChestExpected.arrivals
   ||chest.sequenceAssetUnits(a.spendChestExpected.sequence)-chest.sequenceAssetUnits(b.spendChestExpected.sequence))[0];
  if(!fallback)return reject('unsupported','CHEST_COMPLETE_TRANSITION_EMPTY');
  const resourceFrame=e=>({deity:e?.deity?.after??null,
   recipients:(e?.recipients||[]).map(r=>({entityId:r.entityId,attack:r.before.attack+r.attack,health:r.before.health+r.health}))});
  const expected={...fallback.spendChestExpected,sequenceProjection:'complete-terminal-source-orders/no-selected-actual-outcome',
   outcomeReceipts:variants.map(r=>({sequence:r.spendChestExpected.sequence,resourceGrowthExpected:r.resourceGrowthExpected??null,
    resourceFrame:resourceFrame(r.resourceGrowthExpected),
    ...(r.resourceGrowthExpected?.outcomeReceipts?{resourceFrames:r.resourceGrowthExpected.outcomeReceipts.map(resourceFrame)}:{})}))};
  const outcomes=variants.flatMap(r=>r.admissibleOutcomes?.completeTransitions?r.admissibleOutcomes.outcomes:[r.nextState]);
  return {...fallback,status:'observation_boundary',spendChestExpected:expected,
   admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
    expectedCount:outcomes.length,outcomes,
    source:{scope:'current-paid-chest-source-orders',entityIds:expected.sources.map(s=>s.entityId)}}};
 }
 require('./played-minion-resource').projectRewards(draft,playGrowth.sources,
  {allocation:paymentJoin?.scope==='physical-played-resource'
   ?_reqResourcePaymentJoin().projectionAllocation(paymentJoin,candidate):null});
 const resourceGrowth=require('./resource-growth').applyResourceGrowth(node,draft,candidate,{cards,captureBaseRecipients:!!spendChest.expected,
  enumerateArrivals:true,forecastBudget,random:candidate.playedDragonRandom??null,randomRefreshBattlecry});
 if(resourceGrowth.status==='random-branch')return resourceGrowth;
 if(resourceGrowth.status==='observation-boundary')return reject('unsupported',resourceGrowth.reason);
 if(resourceGrowth.reasons?.includes('sdk-outcome-time-budget'))return reject('unsupported','admissible-time-budget');
 if(resourceGrowth.status==='arrival_order_outcomes'){
  const variants=[],outcomes=[];
  for(const order of resourceGrowth.orders){
   const r=applyCandidateTransition(node,{...candidate,resourceArrivalOrder:order},{strict,boardMax,handMax,cards,
    yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget});
   if(!['known','observation_boundary'].includes(r.status)||!r.nextState)return reject('unsupported','MIXED_ARRIVAL_COMPLETE_TRANSITION_UNAVAILABLE');
   const states=r.admissibleOutcomes?.completeTransitions?r.admissibleOutcomes.outcomes:[r.nextState];
   outcomes.push(...states);if(outcomes.length>2048)return reject('unsupported','MIXED_ARRIVAL_COMPLETE_TRANSITION_BUDGET');
   variants.push(r);
  }
  const fallback=variants[0],receipts=variants.flatMap(r=>require('./resource-growth').growthLeaves(r.resourceGrowthExpected));
  if(fallback&&!receipts.length&&candidate.action.heroChoiceExpected?.policy==='arrival'
   &&resourceGrowth.orders[0].some(entry=>Object.hasOwn(entry,'minionRace')))return fallback;
  if(!fallback||!receipts.length)return reject('unsupported','MIXED_ARRIVAL_COMPLETE_TRANSITION_EMPTY');
  return {...fallback,status:'observation_boundary',resourceGrowthExpected:{...receipts[0],outcomeReceipts:receipts},
   admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
    expectedCount:outcomes.length,outcomes,source:{scope:'current-owned-stock-and-typed-payment-arrival-orders'}}};
 }
 if(resourceGrowth.status==='terminal_outcomes'){
  const variants=[];
  for(const choices of resourceGrowth.choices){
   const r=applyCandidateTransition(node,{...candidate,resourceArrivalChoices:choices},{strict,boardMax,handMax,cards,
    yearAutomaticTriggerBoundaries,yearAutomaticCounterModel,yearSpendTrinketModel,yearPlayedCardGrowthModel,yearBattlecryHistoryModel,forecastBudget});
   if(!['known','observation_boundary'].includes(r.status)||!r.resourceGrowthExpected||r.admissibleOutcomes)
    return reject('unsupported','ARRIVAL_COMPLETE_TRANSITION_UNAVAILABLE');
   variants.push(r);
  }
  const fallback=variants[0];if(!fallback)return reject('unsupported','ARRIVAL_COMPLETE_TRANSITION_EMPTY');
  return {...fallback,status:'observation_boundary',
   resourceGrowthExpected:{...fallback.resourceGrowthExpected,scope:'complete-current-arrival-outcomes',
    outcomeReceipts:variants.map(r=>r.resourceGrowthExpected)},
   admissibleOutcomes:{scope:'admissible-not-probabilistic',completeTransitions:true,terminalObservation:true,
    expectedCount:variants.length,outcomes:variants.map(r=>r.nextState),
    source:{scope:'current-hand-arrival-recipients'}}};
 }
 const baitCast=require('./demon-bait-growth').projectCast(node,draft,candidate,cards);
 if(baitCast?.status==='observation_boundary')draft.flags={...draft.flags,resourceGrowthObservationRequired:{reasons:[baitCast.reason]}};
 const cast=node.hand.find(e=>e.id===candidate.action?.entityId&&e.cardId===candidate.action?.cardId);
 if(!candidate.action?.guideSpellExpected&&candidate.action?.kind==='play'&&cast&&cast.tags?.CONTROLLER===node.playerId&&cast.tags?.ZONE==='HAND'
   &&_reqSpellTriggerSource().spellTriggerSource(cast,id=>cards?.getCard?.(id,false))==='tavern')
   draft.lastTavernSpell={cardId:cast.cardId,basis:'projected-known-cast'};
 if(resourceGrowth.reasons.length)draft.flags={...draft.flags,resourceGrowthObservationRequired:{reasons:resourceGrowth.reasons}};
 const spentApplied=candidate.spendNativeFirst?true:spendModel.applySpendTrinketProjection(node,draft,spending,{cards,random:candidate.spendNativeRandom,skipNative:candidate.spendNativeSkip});
 if(spentApplied?.status==='random-branch')return spentApplied;
 if(!spentApplied)
  return reject('unsupported','SPEND_TRINKET_BASE_EFFECT_CONTRADICTION');
 const playedApplied=playModel.applyPlayedCardGrowth(draft,playGrowth,{cards,random:candidate.playedDragonRandom,skipDragon:candidate.playedDragonSkip});
 if(playedApplied?.status==='random-branch')return playedApplied;
 if(playedApplied===false)return reject('unsupported','PLAY_GROWTH_BASE_EFFECT_CONTRADICTION');
 if(!historyModel.applyBattlecryHistory(draft,historyGrowth))return reject('unsupported','BATTLECRY_HISTORY_BASE_EFFECT_CONTRADICTION');
 const scars=yearBattlecryHistoryModel?(battlecryCallbacks?.battleScarsExpected
  ??historyModel.battleScarsExpected(node,candidate.action,id=>cards?.getCard?.(id,false),null,cards??undefined)):null;
 if(scars)historyModel.projectBattleScars(draft,scars);
 const demonApplied=demonModel.applyDemonPlayGrowth(draft,demonGrowth,{cards,random:candidate.playedDragonRandom});
 if(demonApplied?.status==='random-branch')return demonApplied;
 if(!demonApplied)return reject('unsupported','DEMON_PLAY_BASE_EFFECT_CONTRADICTION');
 const lichDamage=_reqTavernSteal().projectLichDamage(node,draft,candidate,cards);
 if(lichDamage.status==='random-branch')return lichDamage;
 if(lichDamage.status==='observation-boundary')return reject('unsupported',lichDamage.reason);
 const weaverApplied=weaverModel.apply(draft,weaverGrowth,{cards,random:candidate.playedDragonRandom});
 if(weaverApplied?.status==='random-branch')return weaverApplied;
 if(!weaverApplied)return reject('unsupported','DEMON_WEAVER_GROWTH_CONTRADICTION');
 // Weaver's projection already owns the discovery's minimum damage when
 // both effects coexist. Without that projection, price the same known
 // minimum once and keep the random discover at its observation boundary.
 let discoveryMinDamage=0;
 const hasRewinder=(node.board||[]).some(e=>['BG26_174','BG26_174_G'].includes(e.cardId)
  &&!e.tags?.SILENCED&&!e.tags?.DORMANT);
 if(draft.flags?.demonDiscoveryObservationRequired&&!weaverGrowth.payment&&!hasRewinder){
  const played=node.hand.find(e=>e.id===candidate.action?.entityId),preview=played&&demonModel.demonDiscoveryPreview(played,node,
   {cards,card:id=>cards?.getCard?.(id,false)});
  if(preview){
   const payment=_reqLifePayment().plan({rawHealth:node.rawHealth,armor:node.armor,price:preview.heroDamage.min});
   if(payment?.allowed){const beforeLife={...draft};discoveryMinDamage=payment.price;draft.rawHealth=payment.afterRawHealth;
    draft.armor=payment.afterArmor;draft.health=draft.rawHealth+draft.armor;
    _reqLifePayment().applyHealthThreshold(draft,beforeLife);}
  }
 }
 if(automatic&&(automatic.counterUpdates.length||automatic.statGrants.length)){
  const update=_reqAutomaticTriggerModel().applyAutomaticCounterUpdates(draft,automatic,
   {cards,forecastBudget,random:candidate.playedDragonRandom});
  if(update.status==='unsupported')return reject(update.status,update.reason);
  if(update.status==='observation_boundary'){
   if(automaticBoundary)automaticBoundary={...automaticBoundary,unmodeled:[...automaticBoundary.unmodeled,update.reason]};
   else automaticBoundary={reason:update.reason,sources:automatic.sources,unmodeled:['purchase-growth']};
  }else{
   draft.automaticCounterEvents=[...(node.automaticCounterEvents||[]),...automatic.events];
  }
 }
 if(healthPurchase.currency==='health'){
  const rewind=healthPurchase.ashenRewind,growth=rewind?.shopGrowth;
  draft.rawHealth=rewind?healthPurchase.rawHealth:healthPurchase.payment.afterRawHealth;
  draft.armor=rewind?healthPurchase.armor:healthPurchase.payment.afterArmor;
  draft.health=draft.rawHealth+draft.armor;
  if(growth)for(const unit of _reqWeaverPlayGrowth().currentAshenShopRecipients(draft)){
   unit.tags.ATK+=growth.attack;unit.tags.HEALTH+=growth.health;
  }
  if(healthPurchase.continuationKnown)_reqLifePayment().applyHealthThreshold(draft,node);
  if(!healthPurchase.continuationKnown)draft.flags={...draft.flags,healthPurchaseObservationRequired:true,
    ...(candidate.conditionalCoinUse?{conditionalCoinUse:candidate.conditionalCoinUse}:{})};
  draft.transitionEvents=[...(draft.transitionEvents||[]),{kind:'health-purchase-payment',entityId:candidate.action.entityId,
    sourceId:String(healthPurchase.heroId),targetId:String(candidate.action.entityId),effectId:'current-health-purchase',phase:'recruit',lifetime:'once',
    cost:healthPurchase.cost,benefit:0,uncertainty:'declared-current-price-substitution',
    resource:'health',amount:healthPurchase.price,delta:rewind?0:-healthPurchase.price,
    armorPaid:healthPurchase.payment.armorPaid,healthPaid:healthPurchase.payment.healthPaid,receipt:'unobserved'}];
 }
 if(candidate.action.kind==='refresh'&&Number.isSafeInteger(node.freeRefreshCount)&&node.freeRefreshCount>0){
  const price=healthRefresh.quote;
  if(price?.status==='bound'&&price.entityId===candidate.action.entityId&&price.currency==='gold'&&price.goldCost===0)
   draft.freeRefreshCount=node.freeRefreshCount-1;
 }
 if(healthRefresh.paid){
  if(!healthRefresh.soulRewind&&!healthRefresh.ashenRewind){
   draft.rawHealth=healthRefresh.payment.afterRawHealth;draft.armor=healthRefresh.payment.afterArmor;draft.health=draft.rawHealth+draft.armor;
   // Only a settled no-feedback payment can value this intrinsic layer.
   // An unmodeled rewind/heal can undo the raw-life crossing before observation.
   if(_reqHealthPurchase().continuation(node,id=>cards?.getCard?.(id,false)).known)
    _reqLifePayment().applyHealthThreshold(draft,node);
  }
  // Upfront damage is priced once. Rewinds, counter priority, and unseen new
  // stock require a new observation; no forecast chooses a future shop.
  draft.flags={...draft.flags,healthRefreshObservationRequired:true};
  draft.transitionEvents=[...(draft.transitionEvents||[]),{kind:'health-refresh-payment',sourceId:String(healthRefresh.heroId),
   targetId:String(candidate.action.entityId),effectId:'current-health-refresh',phase:'recruit',lifetime:'once',cost:healthRefresh.cost,benefit:0,
   uncertainty:'declared-current-price-substitution',resource:'health',amount:healthRefresh.price,delta:-healthRefresh.price,
   armorPaid:healthRefresh.payment.armorPaid,healthPaid:healthRefresh.payment.healthPaid,receipt:'unobserved',scope:'upfront-only'}];
 }
 // Removing / acquiring a hand card closes or appends its slot. Preserve the
 // actual known order through every shared transition; stale positions made
 // a valid future activation disagree with the freshly deployed hand. An
 // unordered observation still supplies no invented left/right information.
 if(node.hand.every((e,i)=>e.tags?.ZONE_POSITION===i+1))
  draft.hand=draft.hand.map((e,i)=>e.tags&&e.tags.ZONE_POSITION!==i+1?{...e,tags:{...e.tags,ZONE_POSITION:i+1}}:e);
 _reqTavernSpellPrimary().projectFamilyPlay(node,draft,candidate,cards);
 const spellbookGrowth=yearSpendTrinketModel?spendModel.applySpellbook(node,draft,candidate,
  {cards,random:candidate.spendSpellbookRandom,skipNative:candidate.spendSpellbookSkip,parentExpected:spending.expected}):null;
 if(spellbookGrowth?.status==='random-branch')return spellbookGrowth;
 const replacementGrowth=yearSpendTrinketModel?spendModel.applyReplacement(node,draft,candidate,
  {cards,parentExpected:spellbookGrowth?.expected??spending.expected}):null;
 if(draft.board.length>boardMax||draft.hand.length>handMax||draft.gold<0)return reject('illegal','CAPACITY_PREFIX');
 require('./deployment-opportunity').carryRetainedHandGrowth(node,draft,{cards});
 if(automaticBoundary)draft.flags={...draft.flags,
  automaticTriggerObservationRequired:automaticBoundary};
 require('./stat-lifetime-receipt').projectIdentity(draft,candidate.action,node);
 const expedition=_reqHeroTriggerOpportunity().expeditionUnlock(node,draft,cards);
 if(expedition)draft.flags={...draft.flags,expeditionUnlockPending:expedition};
 const paidGold=_reqEconomyInvestment().goldSpentGrowth.payment(candidate);
 const openingSpend=_reqHeroTriggerOpportunity().projectEternusSpend(node,draft,candidate,paidGold,cards);
 _reqHeroTriggerOpportunity().projectWaxWarbandSpend(node,draft,paidGold,cards);
 if(openingSpend)draft.flags={...draft.flags,eternusOpeningSpend:openingSpend};
 const openingPurchases=_reqHeroTriggerOpportunity().projectArtanisPurchases(node,draft,candidate,cards);
 if(openingPurchases)draft.flags={...draft.flags,artanisOpeningPurchases:openingPurchases};
 const discoverTier=_reqHeroTriggerOpportunity().projectVanessaTier(node,candidate,cards);
 if(discoverTier)draft.flags={...draft.flags,vanessaDiscoverTier:discoverTier};
 const conditionedBoundary=draft.flags?.conditionedOpportunityObservationRequired?.entries.some(_reqHeroResourcePlan().opportunityNeedsObservation)&&(!ownedRefillPlay&&!purchasedBodyPlay
  ||!_modUtil.isDeepStrictEqual(draft.flags.conditionedOpportunityObservationRequired,node.flags?.conditionedOpportunityObservationRequired));
 const undead=require('./undead-player-bonus'),acquisitionUndeadUnknown=acquisitionUndeadLayers
  .filter(r=>r.status==='unknown'||!undead.knownHealth(r)),
  nativeFloorOnly=candidate.action.kind==='buy'&&acquisitionUndeadUnknown.length===1
   &&undead.nativePurchaseFloorOnly(draft.flags?.goldSpendObservationRequired,candidate.action.cardId);
 const stopsAtReceipt=candidate.terminalForState?candidate.terminalForState(node):candidate.terminal;
 const unresolvedEffects=upgradeDiscount.status==='observation-boundary'||draft.flags?.goldSpendObservationRequired&&!nativeFloorOnly
  ||draft.flags?.boardEntryObservationRequired||draft.flags?.nativeBattlecryObservationRequired||draft.flags?.nativeThresholdObservationRequired
  ||conditionedBoundary||draft.flags?.linkedUseObservationRequired||saleCounters.status==='observation_boundary'||purchaseTrinkets.status==='observation_boundary'
  ||draft.flags?.healthRefreshObservationRequired||draft.flags?.resourceGrowthObservationRequired||draft.flags?.guideSpellObservationRequired
  ||automaticBoundary||ordinarySpendProjection?.status==='observation_boundary'||spendBounty.status==='observation_boundary'
  ||spendChest.status==='observation_boundary'||spending.status==='observation_boundary'||playGrowth.status==='observation_boundary'
  ||historyGrowth.status==='observation_boundary'||demonGrowth.status==='observation_boundary'||weaverGrowth.status==='observation_boundary';
 const otherBoundary=stopsAtReceipt||unresolvedEffects;
 const modelBoundary=upgradeDiscount.reason||(candidate.modelBoundaryForState?candidate.modelBoundaryForState(node):candidate.modelBoundary);
 const hats=require('./deryl-hat-sale').project(node,draft,candidate,cards);
 if(hats?.status==='observation_boundary')draft.flags={...draft.flags,derylHatSaleObservationRequired:true};
 const summonTrinketExpected=_reqBoardEntry().summonReplacementExpected(node,draft,candidate,cards);
 const unresolvedObservation=purchasedBodyPlay||unresolvedEffects||expedition||openingSpend?.awaitingUnlock.length||openingPurchases?.awaitingUnlock.length||draft.flags?.summonTrinketObservationRequired
  ||spellbookGrowth?.status==='observation_boundary'||replacementGrowth?.status==='observation_boundary'||hats?.status==='observation_boundary';
 const otherObservation=stopsAtReceipt||unresolvedObservation;
 const undeadPurchaseFloor=!otherObservation&&acquisitionUndeadUnknown.length
  ?undead.purchasedBodyFloor(node,draft,candidate.action,acquisitionUndeadUnknown):null;
 const finalTransition={status:otherObservation||acquisitionUndeadUnknown.length?'observation_boundary':'known',
  nextState:draft,events:draft.transitionEvents,
  ...(stopsAtReceipt&&candidate.combatKnownBeforeReceipt&&!unresolvedObservation&&!acquisitionUndeadUnknown.length
   ?{combatKnownBeforeReceipt:true}:{}),
  ...(undeadPurchaseFloor?{undeadPurchaseFloor}:{}),
  ...(goldSpendGrowth.status!=='not-applicable'?{goldSpendGrowth}:{}),
  ...(ordinarySpendProjection?{ordinarySpendProjection}:{}),
  ...(acquisitionUndeadLayers.length?{acquisitionUndeadLayers}:{}),
  ...(spending.nativeApplied?{spendTrinketNativeApplied:true}:{}),
  ...(replacementGrowth?.expected||spellbookGrowth?.expected?{spendTrinketExpected:replacementGrowth?.expected??spellbookGrowth.expected}:{}),
  ...(summonTrinketExpected?{summonTrinketExpected}:{}),
  ...(weaverGrowth.payment||discoveryMinDamage?{weaverGrowthDamage:weaverGrowth.nativeLifeDamage??weaverGrowth.payment?.price??discoveryMinDamage}:{}),
  ...(baitCast?.expected?{demonBaitCastExpected:baitCast.expected}:{}),
  ...(upgradeDiscount.expected?{upgradeDiscountExpected:upgradeDiscount.expected}:{}),
  ...(hats?.expected?{derylHatSaleExpected:hats.expected}:{}),
  ...(scars?{battleScarsExpected:scars}:{}),
  ...(!otherBoundary&&hats?.outcomes?{admissibleOutcomes:hats.outcomes}:{}),
  ...(battlecryCallbacks?.status==='modeled'?{battlecryCallbacksExpected:
    require('./battlecry-callback-receipt').create(node,draft,candidate,battlecryCallbacks,cards)}:{}),
  ...(spendBounty.expected?{spendBountyExpected:spendBounty.expected}:{}),
  ...(spendChest.expected?{spendChestExpected:spendChest.expected}:{}),
  ...(resourceGrowth.expected?{resourceGrowthExpected:resourceGrowth.expected}:{}),
  ...(findThirdProjection?{findThirdProjection}:{}),
  ...(goldSpendGrowth.reasons?.length?{reasons:goldSpendGrowth.reasons}:ordinarySpendProjection?.reasons.length?{reasons:ordinarySpendProjection.reasons}:acquisitionUndeadUnknown.length?{reasons:acquisitionUndeadUnknown.map(r=>r.reason)}:spendBounty.reasons?.length?{reasons:spendBounty.reasons}:spendChest.reasons?.length?{reasons:spendChest.reasons}:resourceGrowth.reasons.length?{reasons:resourceGrowth.reasons}:automaticBoundary?{reasons:[automaticBoundary.reason]}:spending.reasons.length?{reasons:spending.reasons}:playGrowth.reasons.length?{reasons:playGrowth.reasons}:historyGrowth.reasons.length?{reasons:historyGrowth.reasons}:demonGrowth.reasons.length?{reasons:demonGrowth.reasons}:weaverGrowth.reason?{reasons:[weaverGrowth.reason]}:hats?.reason?{reasons:[hats.reason]}:otherBoundary&&modelBoundary?{reasons:[modelBoundary]}:{})};
 if(purchasedBodyPlay)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),'purchase-resource-arrival-requires-observation'])];
 if(expedition)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),'expedition-current-power-form-requires-observation'])];
 if(openingSpend?.awaitingUnlock.length)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),'eternus-held-purchase-unlock-requires-observation'])];
 if(openingPurchases?.awaitingUnlock.length)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),'artanis-held-purchase-unlock-requires-observation'])];
 if(spellbookGrowth?.reasons?.length)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),...spellbookGrowth.reasons])];
 if(replacementGrowth?.reasons?.length)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),...replacementGrowth.reasons])];
 if(draft.flags?.summonTrinketObservationRequired)finalTransition.reasons=[...new Set([...(finalTransition.reasons||[]),
  ...draft.flags.summonTrinketObservationRequired.sources.map(s=>s.reason)])];
 return finalTransition;
}
module.exports.applyCandidateTransition=(node,candidate,options={})=>{
 const result=applyCandidateTransition(node,candidate,options),next=result.nextState;
 if(next&&options.cards&&['known','observation_boundary'].includes(result.status)&&node.trinkets?.length){
  const quality=require('./spell-runtime-context').warbandSpellQuality;
  for(const draft of new Set([next,...(result.admissibleOutcomes?.outcomes||[])])){
   const reason=quality.project(node,draft,id=>options.cards.getCard(id,false));
   if(reason){result.status='observation_boundary';result.reasons=[...new Set([...(result.reasons||[]),reason])];}
  }
 }
 if(next?.flags?.nativeStatQuestObservationRequired&&['known','observation_boundary'].includes(result.status)){
  result.status='observation_boundary';
  result.reasons=[...new Set([...(result.reasons||[]),'native-stat-quest-state-unobserved'])];
 }
 if(candidate.action.kind==='buy'&&['known','observation_boundary'].includes(result.status)){
  for(const draft of new Set([next,...(result.admissibleOutcomes?.outcomes||[])].filter(Boolean))){
   _reqHeroResourcePlan().projectPiratePowerDiscount(node,draft,candidate.action,options.cards);
   require('./pirate-turn-purchases').project(node,draft,candidate.action,options.cards);
   const growth=_reqHeroTriggerOpportunity().projectPurchaseShopGrowth(node,draft,candidate.action,options.cards);
   if(growth.expected)result.heroShopPurchaseExpected=growth.expected;
   if(growth.status==='observation_boundary'){
    result.status='observation_boundary';result.reasons=[...(result.reasons||[]),...(growth.reasons||[])];
   }
  }
  if(next)result.events=next.transitionEvents;
 }
 if(next&&candidate.action.kind!=='techUp'&&['known','observation_boundary'].includes(result.status)){
  const upgrade=require('./upgrade-refund'),states=[...new Set([next,...(result.admissibleOutcomes?.outcomes||[])].filter(Boolean))],
   primary=result.upgradeDiscountExpected??null;
  let quotes=states.map(draft=>upgrade.projectAuraQuote(node,draft,candidate,options.cards,{primaryExpected:primary}));
  if(quotes.some(q=>q.status!=='none')){
   quotes=quotes.map((q,index)=>q.status==='none'
    ?upgrade.projectAuraQuote(node,states[index],candidate,options.cards,{primaryExpected:primary,forceReceipt:true}):q);
   if(quotes.some(q=>!q.expected)){
    result.upgradeDiscountExpected=primary?{...primary,primary,quoteUnknown:true}:null;
   }else{
    const receipts=[];
    for(const q of quotes)if(!receipts.some(e=>_modUtil.isDeepStrictEqual(e,q.expected)))receipts.push(q.expected);
    result.upgradeDiscountExpected=receipts.length===1?receipts[0]:{...receipts[0],outcomeReceipts:receipts};
   }
  }
 }
 if(node.questEntities?.length&&next&&['known','observation_boundary'].includes(result.status)){
  const changes=(result.admissibleOutcomes?.outcomes??[next]).map(state=>
   _reqQuestGrowthModels().statQuestReceipt.describe(node,state,id=>options.cards?.getCard?.(id,false))),shared=changes[0];
  if(shared&&changes.every(change=>_modUtil.isDeepStrictEqual(change,shared)))
   result.statQuestExpected=shared;
 }
 // A completed owned-hand use can release an observed protected arrival.
 // Native early-return effects use this same exit; its slot is not free again.
 if(['known','observation_boundary'].includes(result.status)&&next&&(node.protectedHandSpawns||[]).length){
  let waits=false;
  const handMax=options.handMax??node.handMax??10,capacity=require('./trinket-rule-value').protectedSpawnCapacity;
  for(const draft of new Set([next,...(result.admissibleOutcomes?.outcomes||[])])){
   if(draft.flags?.protectedHandSpawnObservationRequired||draft.hand.length>=node.hand.length)continue;
   const {pendingCount,contested}=capacity(draft,{handMax});
   if(!pendingCount)continue;
   draft.flags={...draft.flags,protectedHandSpawnObservationRequired:{reservedSlots:pendingCount,contested}};
   waits=true;
  }
  if(waits)return {...result,status:'observation_boundary',reasons:[...(result.reasons||[]),'PROTECTED_HAND_SPAWN_REQUIRES_OBSERVATION']};
 }
 return result;
};

function projectBattlecryBoardGrowth(node,draft,candidate,cards){
 if(!cards?.getCard)return {status:'not-applicable'};
 const baseAction=candidate.actionForState?.(node)??candidate.action,
  action=baseAction&&baseAction!==candidate.action?{...baseAction,...candidate.action,
   ...(baseAction.tribalBattlecryExpected?{tribalBattlecryExpected:baseAction.tribalBattlecryExpected}:{}),
   ...(baseAction.taughtSpellExpected?{taughtSpellExpected:baseAction.taughtSpellExpected}:{}),
   ...(baseAction.randomRefreshReplayExpected?{randomRefreshReplayExpected:baseAction.randomRefreshReplayExpected}:{}),
   ...(baseAction.spellDiscountReplayExpected?{spellDiscountReplayExpected:baseAction.spellDiscountReplayExpected}:{}),
   ...(baseAction.goldenExpected?{goldenExpected:baseAction.goldenExpected}:{}),
   ...(baseAction.targetBuffExpected?{targetBuffExpected:baseAction.targetBuffExpected}:{})}:candidate.action,
  cardFor=id=>cards.getCard(id,false);
 let played,replays=1;
 if(action.kind==='play')played=node.hand.find(e=>e.id===action.entityId);
 else if(require('./battlecry-replay-actor').matchesAction(action)){
  const actors=require('./battlecry-replay-actor'),actor=actors.sourceBinding(node,actors.findSource(node,action.entityId),cardFor);
  if(!actor||!actors.parametersMatch(action,actor))return {status:'observation-boundary',reason:'battlecry-replay-actor-unbound'};
  played=node.board.find(e=>e.id===action.target);replays=actor.replays;
 }
 if(!played||played.tags?.CARDTYPE!=='MINION')return {status:'not-applicable'};
 const source=cardFor(played.cardId);
 if(played.tags.BATTLECRY!==1&&!source?.mechanics?.includes('BATTLECRY'))return {status:'not-applicable'};
 const repeats=require('./battlecry-repeat').battlecryRepeats(node,cardFor,{replays,source:played});
 require('./battlecry-repeat').consumeRepeatCharges(draft,repeats.consumed);
 if(repeats.status!=='known')return {status:'observation-boundary',reason:repeats.reason};
 const history=require('./battlecry-history-model'),historyReplay=action.kind==='play'
  ?history.battleScarsPhysicalBinding(node,action,cardFor,cards):history.battleScarsReplayBinding(node,action,cardFor,cards);
 if(!historyReplay&&history.hasBattleScarsMark(node.board)
  &&!history.battleScarsExpected(node,action,cardFor,null,cards)){
  draft.flags={...draft.flags,nativeBattlecryObservationRequired:'battle-scars-firing-requires-observation'};
  return {status:'not-applicable'};
 }
 const result=_reqSdkEndTurn().projectBattlecries(draft,repeats.count,{cards,historyReplay,source:played});
 if(result.battlecryHistoryDispatch)result.battleScarsExpected=history.battleScarsExpected(node,action,cardFor,result.battlecryHistoryDispatch,cards);
 if(result.status==='modeled')draft.transitionEvents=[...(draft.transitionEvents||[]),...result.events.map(e=>({
  sourceId:String(played.id),targetId:String(e.targetId),effectId:'sdk-battlecry-callbacks',phase:'recruit',lifetime:e.lifetime??'permanent',
  cost:null,benefit:e.attack+e.health,attack:e.attack,health:e.health,uncertainty:'deterministic',implementation:result.implementation}))];
 return result.status==='modeled'&&result.unknownSources?.length
  ?{...result,status:'observation-boundary',reason:result.unknownSources[0].reason,knownSourcesModeled:true}:result;
}
