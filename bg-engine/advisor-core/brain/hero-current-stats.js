'use strict';
const _reqDataCurrentActivity = () => require('../data/current-activity');
const _reqDataSeasonCardData = () => require('../data/season-card-data');
const _reqGoldenHammer = () => require('./golden-hammer');
const _reqDataObservedValues = () => require('../data/observed-values');
const powerActivity=require('../data/current-hero-power');
// Actual current hero primary enters the same SDK recruit transition/value
// ledger as minion growth. A legacy utility alone is not a changed board.
const equal=require('node:util').isDeepStrictEqual,current=require('../data/current-visible-state'),
 slots=require('../data/current-script-slots'),runtime=require('./spell-runtime-context'),
 frozen=require('../data/card-catalog.json').records,shared=require('./sdk-end-turn'),present=_reqDataObservedValues().present,
 KEYWORDS={TB_BaconShop_HP_010:{keyword:'DIVINE_SHIELD',duration:'permanent'},TB_BaconShop_HP_024:{keyword:'REBORN',duration:'until-next-turn'}},
 COMBAT_MARKERS={BG25_HERO_103p:'BG25_HERO_103pe'},
 COMBAT_DAMAGE={TB_BaconShop_HP_019:{damage:8,targets:2},TB_BaconShop_HP_027:{damage:4,targets:2},TB_BaconShop_HP_043:{damage:1,targets:'all'}},
 SPIRIT_SWAP='BG20_HERO_201p',SPIRIT_SWAP_STAGE_TWO='BG20_HERO_201p2',SPIRIT_SWAP_MARK='BG20_HERO_201p2e2',
 DEFERRED_TWO_TARGET_IDS=new Set([SPIRIT_SWAP]),
 IDS=new Set(['BG26_HERO_102p','BG26_HERO_102p2','TB_BaconShop_HP_001','TB_BaconShop_HP_702','TB_BaconShop_HP_051','TB_BaconShop_HP_018','TB_BaconShop_HP_046',...DEFERRED_TWO_TARGET_IDS,...Object.keys(KEYWORDS),...Object.keys(COMBAT_MARKERS),...Object.keys(COMBAT_DAMAGE)]),integer=n=>Number.isSafeInteger(n)&&n>=0,
 keywordTags=['DIVINE_SHIELD','REBORN','TAUNT','WINDFURY','MEGA_WINDFURY','VENOMOUS','POISONOUS','STEALTH'];
const { TEMPORARY_KEYWORD_MARKS, spellcraftAttachments, temporaryKeywordDefinitions, permanentKeywordAttachments, invocationKeywordAttachments, keywordAttachmentBinding, temporaryKeywordAttachment, attachedPermanentKeyword, intrinsicKeyword, sameKeywordCarrier, temporaryKeywordMarks } = require('../data/temporary-keyword-marks');
const plainText=text=>String(text??'').replace(/<[^>]*>|\s/g,'');
const HERO_KEYWORD_MARKS={TB_BaconShop_HP_010:'TB_BaconShop_HP_010e',TB_BaconShop_HP_024:'TB_BaconShop_HP_024e2'};

function statAttachmentIds(spellId){return Object.entries(spellcraftAttachments).filter(([id,ids])=>ids.includes(spellId)&&temporaryKeywordDefinitions.get(id)?.statSlots).map(([id])=>id);}
function currentStatAttachment(e,m){
 const rule=temporaryKeywordDefinitions.get(m.cardId);if(!rule?.statSlots)return null;
 const {raw,bound}=keywordAttachmentBinding(e,m);
 return {bound,attack:slots.read(raw,rule.statSlots.attack).value,health:slots.read(raw,rule.statSlots.health).value};
}
function spiritSwapAttachment(e,m){
 if(m.cardId!==SPIRIT_SWAP_MARK)return null;
 const {raw,bound:attached}=keywordAttachmentBinding(e,m),t=raw.tags||{},creatorDbf=t.CREATOR_DBID,
  creator=frozen[SPIRIT_SWAP_STAGE_TWO].identity.dbfId,attack=slots.read(raw,1).value;
 const origin=creatorDbf===creator&&current.currentTag(raw,'CREATOR_DBID')&&integer(t.CREATOR)
  &&t.CREATOR>0&&current.currentTag(raw,'CREATOR'),
  bound=attached&&frozen[SPIRIT_SWAP_MARK].identity.dbfId===109318&&slots.unused(raw,3)
   &&(creatorDbf==null||origin);
 return {bound,attack:bound&&origin?attack:null,health:bound?0:null,sourceEntityId:origin?t.CREATOR:null,
  allowsReceiptAmount:bound&&!Object.hasOwn(t,'TAG_SCRIPT_DATA_NUM_1')};
}
function spiritSwapUse(source){
 const disabled=powerActivity.disabled(source),tags=source?.tags||{};
 const used=disabled===true||tags.EXHAUSTED===1&&current.currentTag(source,'EXHAUSTED')
  ?true:disabled===false&&(tags.EXHAUSTED==null||tags.EXHAUSTED===0&&current.currentTag(source,'EXHAUSTED'))?false:null;
 return {used,uses:currentUses(source)};
}

function reconcileRetainedLayer(state,entity,row,{keyword=false}={}){
 if(!row.retainedEnchantmentCardId||row.turn!==state.turn||row.controlEpoch!==(state.keywordInferenceControlEpoch??0))return null;
 const pool=typeof state.activeRows==='function'?state.activeRows():state.entities.values();
 const owner=entity.tags.CONTROLLER,board=[...pool].filter(e=>e.tags?.CONTROLLER===owner
  &&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(e=>({...e,enchantments:state.enchantmentsOn(e.id)})),
  ctx={playerId:owner,clientBuild:state.parser?.clientBuild,board,trinkets:state.snapshot()?.me?.trinkets||[]},
  rows=keyword?state.ruleDerivedKeywordLifetimes:state.ruleDerivedStatLifetimes,
  used=new Set((rows||[]).filter(r=>r!==row&&r.targetId===row.targetId&&r.enchantmentEntityId!=null).map(r=>r.enchantmentEntityId));
 for(const mark of state.enchantmentsOn(entity.id)){
  if(mark.cardId!==row.retainedEnchantmentCardId||used.has(mark.entityId))continue;
  const rule=temporaryKeywordAttachment(ctx,entity,mark);
  if(!rule?.bound||rule.duration!=='until-next-turn'||(keyword?rule.keyword!==row.keyword
   :rule.attack!==row.attack||rule.health!==row.health))continue;
  return {...row,unboundAttachment:false,enchantmentEntityId:mark.entityId,enchantmentCardId:mark.cardId,
   duration:rule.duration,reason:undefined,attachmentReconciledTurn:state.turn,
   scope:'current independently attached layer matches retained effect; expiry remains rule inferred'};
 }
 return null;
}
const service=fn=>require('./automatic-gem-battlecry').forCardFunction(fn);
const TWO_USE_IDS=new Set(['BG26_HERO_102p','BG26_HERO_102p2']);
function currentSousChefStickers(ctx){
 const build=ctx.game?.clientBuild??ctx.clientBuild;
 if(build!==260747||ctx.mode!=='solo')return [];
 return [...new Set((ctx.trinkets||[]).filter(e=>e.cardId==='BG35_MagicItem_801'
  &&e.tags.CONTROLLER===ctx.playerId&&current.visible(e,{types:['BATTLEGROUND_TRINKET'],zones:['PLAY']}))
  .map(e=>e.id??e.entityId))].sort((a,b)=>a-b);
}
function currentUses(source){
 const n=source?.tags?.HEROPOWER_ACTIVATIONS_THIS_TURN;
 return integer(n)&&current.currentTag(source,'HEROPOWER_ACTIVATIONS_THIS_TURN')?n:null;
}
const primary=e=>e.keyword?{primaryKeyword:{targetId:e.targetId,targetZone:e.targetZone,keyword:e.keyword}}:
 {primaryStats:{targetId:e.targetId,targetZone:e.targetZone,attack:e.attack,health:e.health}};
const secondaryState=s=>({hand:s.hand,globalInfo:s.globalInfo,deity:s.deity,questEntities:s.questEntities,questRewardEntities:s.questRewardEntities});
function projectPrimary(draft,source,e,cards){
 if(e.combatDamage)return {status:'modeled'};
 // An empty, known cohort has no primary callback. Payment and its listeners
 // still run through the common transition, rather than erasing the action.
 if(e.statSequence?.length===0)return {status:'modeled'};
 if(e.statSequence)return shared.project(draft,source,{cards,projectedOrder:true,primaryStatSequence:e.statSequence});
 if(e.goldenForm)return _reqGoldenHammer().projectGoldenForm(draft,source,e.targetId,cards);
 if(!e.marker)return shared.project(draft,source,{cards,projectedOrder:true,...primary(e)});
 const target=draft.board.find(t=>t.id===e.targetId),definition=cards.getCard(e.marker,false);
 if(!target||definition?.dbfId!==frozen[e.marker]?.identity.dbfId||target.enchantments?.some(m=>m.cardId===e.marker))return {status:'unknown'};
 target.enchantments=[...(target.enchantments||[]),{cardId:e.marker,attachedEntityId:e.targetId,originEntityId:e.sourceEntityId,projectionOnly:true}];
 return {status:'modeled'};
}
function sourceBinding(ctx,e,cardFor,{spent=false}={}){
 const season=(COMBAT_MARKERS[e?.cardId]||e?.cardId==='TB_BaconShop_HP_046'&&(ctx.clientBuild??ctx.game?.clientBuild)===260747)?_reqDataSeasonCardData().seasonCardData(ctx.clientBuild??ctx.game?.clientBuild):null;
 const c=e&&cardFor(e.cardId),f=e&&(season?.catalog?.records??frozen)[e.cardId],t=e?.tags||{},cost=Object.hasOwn(t,'COST')
  ?current.currentTag(e,'COST')?t.COST:null:f?.printed.cost;
 if(!IDS.has(e?.cardId)||c?.id!==e.cardId||c.dbfId!==f?.identity.dbfId||c.type!=='Hero_power'||c.set!=='Battlegrounds'
  ||c.text!==(f.printed.templateText??f.printed.text)||!current.visible(e,{types:['HERO_POWER'],zones:['PLAY']})
  ||t.CONTROLLER!==ctx.playerId||!integer(cost)||!spent&&(t.EXHAUSTED===1||powerActivity.disabled(e)===true))return null;
 return {entityId:e.id??e.entityId,cardId:e.cardId,cost};
}
function inspect(ctx,sourceId,targetId,cardFor,cards=null,additionalTargetId=null){
 const context=runtime.stamp(ctx),source=ctx.heroPowers?.find(e=>(e.id??e.entityId)===sourceId),
  actor=sourceBinding(ctx,source,cardFor),target=[...(ctx.board||[]),...(ctx.shop||[])].find(e=>e.id===targetId),cohort=source?.cardId==='TB_BaconShop_HP_051';
 if(!context||!actor||!Number.isFinite(ctx.gold)||ctx.gold<actor.cost)return null;
 const stickerIds=currentSousChefStickers(ctx),twoUses=TWO_USE_IDS.has(source.cardId),limit=(twoUses?2:1)+stickerIds.length,
  uses=twoUses||stickerIds.length?currentUses(source):null,
  activationBudget=uses===null?null:{limit,usedBefore:uses,usedAfter:uses+1,remainingBefore:limit-uses,remainingAfter:limit-uses-1},
  stickerUses=stickerIds.length?{entityIds:stickerIds,nominalGoldRefund:stickerIds.length,
   expectedRefund:integer(ctx.goldCap)?require('./tempo-plan').goldAfterUpgrade(ctx.gold,actor.cost,stickerIds.length,ctx.goldCap)-(ctx.gold-actor.cost):null}:null;
 if(activationBudget&&activationBudget.remainingBefore<=0)return null;
 const combatDamage=COMBAT_DAMAGE[source.cardId];
 if(combatDamage){
  const plain=t=>String(t??'').replace(/<[^>]*>|\s/g,'');
  if(targetId!=null||additionalTargetId!=null||source.used===true
   ||source.tags.CARDTEXT!=null&&plain(source.tags.CARDTEXT)!==plain(cardFor(source.cardId).text)
   ||typeof shared.sdk().mappings[source.cardId]?.startOfCombat!=='function')return null;
  return {schema:'hero-current-stats/v1',context,actor,sourceEntityId:sourceId,sourceCardId:source.cardId,
   targetId:null,targetCardId:null,targetZone:null,tier:null,attack:0,health:0,goldBefore:ctx.gold,cost:actor.cost,
   ...(stickerUses?{stickerUses,observationBoundary:true}:{}),
   recipients:[],combatDamage:{...combatDamage},scope:'schedule current power; fixed SDK owns next combat damage and random targets; no recruit stats or damage credited'};
 }
 if(!cohort&&(!target||!current.visible(target,{zones:['PLAY']})||target.tags.CARDTYPE!=='MINION'
  ||![target.tags.ATK,target.tags.HEALTH].every(integer)))return null;
 const own=cohort||ctx.board.includes(target);if(!cohort&&target.tags.CONTROLLER!==(own?ctx.playerId:ctx.botPlayerId))return null;
 let attack=0,health=0,tier=null,goldenForm=null,statSequence=null,temporaryPrimaries=null;const keyword=KEYWORDS[source.cardId],marker=COMBAT_MARKERS[source.cardId],twoTargets=DEFERRED_TWO_TARGET_IDS.has(source.cardId);
 if(!twoTargets&&additionalTargetId!=null)return null;
 if(twoTargets){
  const second=[...(ctx.board||[]),...(ctx.shop||[])].find(e=>e.id===additionalTargetId),
   literal='选择2个随从。直到下个回合，它们会获得对方的攻击力。',clean=s=>String(s??'').replace(/<[^>]*>|\s/g,'');
  if(clean(cardFor(source.cardId).text)!==literal||source.tags.CARDTEXT!=null&&clean(source.tags.CARDTEXT)!==literal
   ||!second||second.id===target.id||!current.visible(second,{types:['MINION'],zones:['PLAY']})
   ||second.tags.CONTROLLER!==(ctx.board.includes(second)?ctx.playerId:ctx.botPlayerId)
   ||![second.tags.ATK,second.tags.HEALTH].every(integer)||second.tags.HEALTH===0||target.tags.HEALTH===0
   ||[target,second].some(e=>_reqDataCurrentActivity().read(e,'DORMANT').value!==false))return null;
  // Capture both original attacks before either grant or native callback.
  statSequence=[{targetId:target.id,targetZone:own?'BOARD':'SHOP',attack:second.tags.ATK,health:0},
   {targetId:second.id,targetZone:ctx.board.includes(second)?'BOARD':'SHOP',attack:target.tags.ATK,health:0}];
  temporaryPrimaries=statSequence.map((r,i)=>({...r,cardId:[target,second][i].cardId,zone:r.targetZone==='SHOP'?'shop':'board',duration:'until-next-turn'}));
 }else if(cohort){
  if(targetId!=null)return null;
  const roster=require('./tribal-primary-spells').recipients(ctx,cardFor);if(!roster)return null;
  attack=health=1;statSequence=roster.filter(r=>r.races.length===0).map(r=>({targetId:r.entityId,targetZone:'BOARD',attack,health}));
 }else if(source.cardId==='TB_BaconShop_HP_018'){
  if(!own||_reqDataCurrentActivity().read(target,'DORMANT').value!==false)return null;
  attack=10;
 }else if(source.cardId==='TB_BaconShop_HP_046'){
  if(!own||_reqDataCurrentActivity().read(target,'DORMANT').value!==false)return null;
  const pair=_reqGoldenHammer().goldenPair(target,service(cardFor));if(!pair)return null;
  goldenForm={normalCardId:pair.normal.id,goldenCardId:pair.golden.id};
 }else if(marker){
  if(!own||target.tags.HEALTH<=0||_reqDataCurrentActivity().read(target,'DORMANT').value!==false
   ||target.enchantments?.some(m=>m.cardId===marker))return null;
 }else if(keyword){
  if(_reqDataCurrentActivity().read(target,'DORMANT').value!==false)return null;
 }else if(['TB_BaconShop_HP_001','TB_BaconShop_HP_702'].includes(source.cardId)){
  // {0} is the purchase/death countdown; both stat axes use current {1}.
  attack=slots.read(source,2).value;health=attack;
  if(!integer(attack)||!integer(health))return null;
 }else{
  tier=ctx.tier;if(!integer(tier)||tier===0)return null;
  if(source.cardId==='BG26_HERO_102p')attack=tier;else health=tier;
 }
 const draft={...require('./state-semantics').makeSearchState(ctx),heroCardId:ctx.heroCardId},priorSecondary=structuredClone(secondaryState(draft)),targetZone=own?'BOARD':'SHOP',
  result=projectPrimary(draft,source,{targetId,targetZone,attack,health,...keyword,marker,goldenForm,statSequence,sourceEntityId:sourceId},cards??service(cardFor));
 if(result.status!=='modeled')return null;
 const recipients=['board','shop','hand'].flatMap(zone=>(draft[zone]||[]).flatMap(after=>{
  const before=ctx[zone]?.find(e=>e.id===after.id);if(!before)return [];
  const a=after.tags.ATK-before.tags.ATK,h=after.tags.HEALTH-before.tags.HEALTH,
   keywords=keywordTags.filter(k=>present(after.tags[k])!==present(before.tags[k])).map(k=>({tag:k,before:present(before.tags[k]),after:present(after.tags[k])}));
  const addedMarker=marker&&after.id===targetId?marker:null,
   thresholdShield=goldenForm?_reqGoldenHammer().goldenThresholdExpected(before,after,ctx):null;
  return a||h||keywords.length||addedMarker||after.cardId!==before.cardId||temporaryPrimaries?.some(p=>p.targetId===after.id)?[{id:after.id,cardId:before.cardId,
   ...(after.cardId!==before.cardId?{afterCardId:after.cardId}:{}),owner:after.tags.CONTROLLER,zone:after.tags.ZONE,
   attackBefore:before.tags.ATK,healthBefore:before.tags.HEALTH,attackGain:a,healthGain:h,keywords,
   ...(thresholdShield?{thresholdShield}:{}),...(addedMarker?{addedMarker}:{})}]:[];
 }));
 return {schema:'hero-current-stats/v1',context,actor,sourceEntityId:sourceId,sourceCardId:source.cardId,
  ...(!recipients.length?{primaryUnchanged:true}:{}),
  ...(activationBudget?{activationBudget}:{}),
  ...(stickerUses?{stickerUses}:{}),
  targetId:targetId??null,targetCardId:target?.cardId??null,targetZone,tier,attack,health,...keyword,
  ...(statSequence?{statSequence}:{}),
  ...(twoTargets?{additionalTargetId,temporaryPrimaries,duration:'until-next-turn',inputFlowVerified:false,
   inputImplementation:'hero-two-current-target-clicks/v1',
   scope:'captured original attacks; native primary/callback projection; sequential two-target input implemented, natural protocol unverified'}:{}),
  ...(source.cardId==='TB_BaconShop_HP_018'?{duration:'until-next-turn',temporaryPrimary:{attack:10,health:0}}:{}),
  ...(goldenForm?{goldenForm:{...goldenForm,...(result.staticRepeatContinuation?{staticRepeatContinuation:true}:{})},duration:'permanent',
   observationBoundary:result.staticRepeatContinuation!==true,scope:result.staticRepeatContinuation
    ?'native golden primary and derived static repeat passive; owned follow-through may be planned; every real input still rebinds after receipt'
    :'known SDK golden primary; new form current counters/identity and callbacks require fresh observation; no earned triple reward'}:{}),
  ...(marker?{marker,duration:'next-combat-only',scope:'schedule source-bound target; SDK owns combat destruction and resummoning, no recruit stats granted'}:{}),
  ...(keyword?{observationBoundary:!equal(priorSecondary,secondaryState(draft))||recipients.some(r=>r.attackGain||r.healthGain
   ||r.keywords.some(k=>r.id!==targetId||k.tag!==keyword.keyword))}:{}),
  ...(stickerUses&&stickerUses.expectedRefund===null?{observationBoundary:true}:{}),
  goldBefore:ctx.gold,cost:actor.cost,recipients};
}
function buildCandidates({action,entity,ctx,brain,durationMs,forecastTargets=false}){
 const cardFor=id=>brain.card(id),cohort=entity.cardId==='TB_BaconShop_HP_051',targetless=cohort||!!COMBAT_DAMAGE[entity.cardId],
  twoTargets=DEFERRED_TWO_TARGET_IDS.has(entity.cardId),actor=twoTargets?sourceBinding(ctx,entity,cardFor):null;
 if(twoTargets&&!actor)return [];
 if(targetless&&action.targets?.length)return [];
 // Only the blocked-option adapter asks for semantic future targets. The
 // same current primary inspect rejects unsupported ownership/effects; the
 // normal legal path continues to use the actual target list exclusively.
 const targets=[...new Set(forecastTargets&&!targetless?[...(ctx.board||[]),...(ctx.shop||[])].map(e=>e.id):action.targets||[])],
  pairs=targetless?[[null,null]]:twoTargets?targets.flatMap(a=>targets.filter(b=>b!==a).map(b=>[a,b])):targets.map(a=>[a,null]);
 if(twoTargets){
  const bodies=new Map([...ctx.board,...ctx.shop,...ctx.hand].map(e=>[e.id,e])),own=new Set(ctx.board.map(e=>e.id)),
   gain=([a,b])=>(own.has(a)?bodies.get(b)?.tags.ATK??0:0)+(own.has(b)?bodies.get(a)?.tags.ATK??0:0);
  // Only scheduling uses the visible primary. The existing SDK and terminal
  // valuation still own every compared effect; no pair earns extra utility.
  pairs.sort((a,b)=>gain(b)-gain(a));
 }
 return pairs.flatMap(([target,additionalTarget])=>{
  const cache=new WeakMap(),expected=(node,options={})=>{
   if(!cache.has(node)){
    if(twoTargets)require('./decision-budget').checkForecastBudget(options.forecastBudget,'hero-two-target-binding');
    cache.set(node,inspect(node,entity.id??entity.entityId,target,cardFor,brain.cards,additionalTarget));
   }
   return cache.get(node);
  },initial=twoTargets?{cost:actor.cost}:expected(ctx);if(!initial)return [];
  const bind=(node,options)=>{const e=expected(node,options);return e&&e.cost===initial.cost?{...action,cardId:entity.cardId,target,
   ...(twoTargets?{additionalTarget}:{}),
   targetZone:e.targetZone,heroStatsExpected:e,growthRouteIds:e.combatDamage?[]:[e.keyword?'observed-hero-current-keyword':'observed-hero-current-stat-growth'],reason:e.combatDamage?'预备下场战斗伤害：与同一对手交由固定SDK比较，不计即时成长':e.goldenForm?'按固定SDK比较当前变金效果；不当作三连，实际新形态到账后重算':e.marker?'标记实际友方目标；战斗开始及空位复活交由固定SDK比较，不预支招募属性':e.keyword?`使用${brain.card(entity.cardId).name}：比较实际关键词、战力及当前费用`:`使用${brain.card(entity.cardId).name}：比较当前+${e.attack}/+${e.health}及后续操作`}:null;};
  if(initial.goldenForm&&require('./hero-power-opportunity').openingGoldenPowerReserved(ctx,target,brain))return [];
  const candidate={action:twoTargets?{...action,cardId:entity.cardId,target,additionalTarget}:bind(ctx),actionForState:bind,cost:initial.cost,utility:0,durationMs,terminal:initial.observationBoundary===true,
   terminalForState:node=>expected(node)?.observationBoundary===true,
   growthRouteIds:initial.combatDamage?[]:[initial.keyword?'observed-hero-current-keyword':'observed-hero-current-stat-growth'],
   ...(initial.activationBudget?{repeatableForState:n=>!!expected(n)?.activationBudget?.remainingBefore}:{}),
   validate:n=>!n.flags?.heroStatsUsed?.[action.entityId]&&!!expected(n),apply:(draft,node)=>{
    const e=expected(node),source=node.heroPowers?.find(s=>(s.id??s.entityId)===action.entityId);
    if(!e||e.cost!==initial.cost||node.flags?.heroStatsUsed?.[action.entityId])return false;
    const result=projectPrimary(draft,source,e,brain.cards);
    if(result.status!=='modeled')return false;
    draft.gold+=e.stickerUses?.expectedRefund??0;
    const spent=e.activationBudget?.remainingAfter!==undefined?e.activationBudget.remainingAfter===0:true;
    draft.flags={...draft.flags,heroStatsUsed:{...draft.flags?.heroStatsUsed,[action.entityId]:spent},
     heroCombatModeledUses:{...draft.flags?.heroCombatModeledUses,[action.entityId]:{cardId:entity.cardId,targetId:e.targetId}}};
    draft.heroPowers=draft.heroPowers.map(p=>(p.id??p.entityId)!==action.entityId?p:{...p,used:spent,tags:{...p.tags,EXHAUSTED:spent?1:0,
     ...(e.activationBudget?{HEROPOWER_ACTIVATIONS_THIS_TURN:e.activationBudget.usedAfter}:{})}});
    if(e.marker)draft.flags.temporaryHeroCombatMarkers=[...(draft.flags.temporaryHeroCombatMarkers||[]),
     {id:e.targetId,cardId:e.targetCardId,marker:e.marker}];
    if(e.temporaryPrimary)draft.flags.temporaryStats=[...temporaryStatMarks(draft),{
     key:`hero:${action.entityId}:${node.turn}:${e.targetId}`,id:e.targetId,cardId:e.targetCardId,
     sourceCardId:entity.cardId,zone:'board',...e.temporaryPrimary,duration:'until-next-turn'}];
    if(e.temporaryPrimaries)recordTemporaryStatEvents(draft,e.temporaryPrimaries,{sourceEntityId:action.entityId,sourceCardId:entity.cardId});
    if(e.keyword&&e.duration==='until-next-turn')draft.flags.temporaryHeroKeywords=[...temporaryKeywordMarks(node),
     {id:e.targetId,cardId:e.targetCardId,zone:e.targetZone==='SHOP'?'shop':'board',keyword:e.keyword}];
    draft.transitionEvents=[...(draft.transitionEvents||[]),...e.recipients.flatMap(r=>{
     const temporary=e.temporaryPrimary&&r.id===e.targetId?e.temporaryPrimary:e.temporaryPrimaries?.find(p=>p.targetId===r.id);
     return [
     ...(r.attackGain||r.healthGain?(temporary?[
      {lifetime:'until-next-turn',benefit:temporary.attack+temporary.health},
      ...(r.attackGain+r.healthGain!==temporary.attack+temporary.health?
       [{lifetime:'unverified-retention',benefit:r.attackGain+r.healthGain-temporary.attack-temporary.health}]:[])]
      :[{lifetime:e.keyword||e.temporaryPrimary||e.temporaryPrimaries?'unverified-retention':'permanent',benefit:r.attackGain+r.healthGain}])
      .map(value=>({sourceId:String(action.entityId),targetId:String(r.id),effectId:'hero-current-stats',phase:'recruit',
       ...value,cost:null,uncertainty:'deterministic'})):[]),
     ...(r.keywords||[]).map(k=>({sourceId:String(action.entityId),targetId:String(r.id),effectId:'hero-keyword:'+k.tag,phase:'recruit',
      lifetime:k.tag===e.keyword?e.duration:'unverified-retention',cost:null,benefit:null,uncertainty:'deterministic'}))];})];return true;
   }};
  if(twoTargets)candidate.candidateForState=(node,options)=>{
   const bound=bind(node,options);return bound?{...candidate,action:bound,candidateForState:undefined}:null;
  };
  return [candidate];
 });
}
function forecastTwoTarget(ctx,action,cardFor,cards=null){
 const e=DEFERRED_TWO_TARGET_IDS.has(action.cardId)&&inspect(ctx,action.entityId,action.target,cardFor,cards,action.additionalTarget);
 if(!e)return {status:'observation-boundary',unknown:['current-two-target-primary-unbound']};
 const draft=require('./state-semantics').makeSearchState(ctx),source=draft.heroPowers.find(p=>(p.id??p.entityId)===action.entityId),
  result=projectPrimary(draft,source,e,cards??service(cardFor));
 if(result.status!=='modeled')return {status:'observation-boundary',unknown:[result.reason??'native-two-target-primary-unbound']};
 draft.gold-=e.cost;draft.heroPowers=draft.heroPowers.map(p=>(p.id??p.entityId)===action.entityId?{...p,tags:{...p.tags,EXHAUSTED:1}}:p);
 recordTemporaryStatEvents(draft,e.temporaryPrimaries.map(p=>({...p,lifetime:p.duration})),{sourceEntityId:action.entityId,sourceCardId:action.cardId});
 return {status:'deterministic',nextState:draft,expected:e,events:result.events,implementation:result.implementation,inputFlowVerified:false};
}
// Reuse the existing late-bound candidate protocol: an observed hand/shop
// body becomes a possible hero target only after the shared deployment T.
// No eighth body or provisional input target is inserted into the root.
function deploymentTargetCandidates({brain,ctx,candidates,durationMs}){
 const shared=require('./planning-state'),targets=shared.observedDeployments(ctx,candidates),out=[],cardFor=id=>brain.card(id);
 for(const power of ctx.heroPowers||[]){
  if(COMBAT_DAMAGE[power.cardId])continue;
  const actor=sourceBinding(ctx,power,cardFor);if(!actor)continue;
  if(DEFERRED_TWO_TARGET_IDS.has(power.cardId)){
   const visible=new Set([...ctx.board,...ctx.shop].map(e=>e.id)),
    future=new Map([...targets].filter(([id])=>!visible.has(id)));
   if(!future.size)continue;
   const action={kind:'heroPower',entityId:actor.entityId,cardId:actor.cardId,
    targets:[...visible,...future.keys()],forecastOnly:true,
    reason:'部署已观察到的随从后，按两个实际目标的原始攻击力重新比较临时增益'};
   // The same lazy pair provider supplies both current and deployed targets.
   // Only a real projected play of an observed body opens this continuation;
   // neither a future client option nor a generated identity enters the root.
   for(const candidate of buildCandidates({brain,ctx,action,entity:power,durationMs})){
    const waiting=[candidate.action.target,candidate.action.additionalTarget].flatMap(id=>future.has(id)?[future.get(id)]:[]);
    if(!waiting.length)continue;
    out.push(shared.afterDeploymentCandidate({ctx,targets:waiting,action:candidate.action,cost:actor.cost,durationMs,
     build:(node,options)=>candidate.candidateForState(node,options)}));
   }
   continue;
  }
  if(power.cardId==='TB_BaconShop_HP_051'){
   if(!targets.size||candidates.some(c=>c.action.heroStatsExpected?.sourceEntityId===actor.entityId))continue;
   const action={kind:'heroPower',entityId:actor.entityId,cardId:actor.cardId,target:null,forecastOnly:true,
    reason:'部署已观察到的随从后，按实际无类型阵容比较全场增益'};
   out.push(shared.afterDeploymentCandidate({ctx,targets:[...targets.values()],action,cost:actor.cost,durationMs,build:node=>{
    const source=node.heroPowers?.find(e=>(e.id??e.entityId)===actor.entityId&&e.cardId===actor.cardId);
    return source?buildCandidates({brain,ctx:node,action,entity:source,durationMs})[0]:null;
   }}));continue;
  }
  for(const target of targets.values()){
   const action={kind:'heroPower',entityId:actor.entityId,cardId:actor.cardId,target:target.id,
    targets:[target.id],forecastOnly:true,reason:'部署已观察到的随从后，再比较已知英雄效果；新选项与回执后重新绑定'};
   out.push(shared.afterDeploymentCandidate({ctx,target,action,cost:actor.cost,durationMs,build:node=>{
    const source=node.heroPowers?.find(e=>(e.id??e.entityId)===actor.entityId&&e.cardId===actor.cardId);
    return source?buildCandidates({brain,ctx:node,action,entity:source,durationMs})[0]:null;
   }}));
  }
 }
 return out;
}
function validateAction(state,action,cardFor,cards=null){const ctx=runtime.fromState(state,cardFor),e=ctx&&inspect(ctx,action.entityId,action.target,cardFor,cards,action.additionalTarget);
 return !!e&&equal(e,action.heroStatsExpected);}
function capture(state,action,cardFor,cards=null){const ctx=runtime.fromState(state,cardFor),source=ctx?.heroPowers.find(e=>(e.id??e.entityId)===action.entityId);
 const pair=action.heroStatsExpected?.additionalTargetId!=null,keywordMark=HERO_KEYWORD_MARKS[action.cardId];
 return {context:ctx&&runtime.stamp(ctx),actor:ctx&&sourceBinding(ctx,source,cardFor,{spent:true}),
  ...(pair?{activation:spiritSwapUse(source)}:keywordMark||action.heroStatsExpected?.combatDamage||action.heroStatsExpected?.primaryUnchanged||action.heroStatsExpected?.activationBudget?{activation:{used:powerActivity.disabled(source)===true?true:source?.used??(source?.tags.EXHAUSTED===1),
   uses:keywordMark||action.heroStatsExpected?.activationBudget?currentUses(source):source?.tags.HEROPOWER_ACTIVATIONS_THIS_TURN}}:{}),
  ...(keywordMark?{keywordLine:state.parser?.lineNumber,keywordAttachments:[...state.entities.values()]
   .filter(e=>e.cardId===keywordMark&&current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})
    &&e.tags.CONTROLLER===ctx?.playerId&&e.tags.ATTACHED===action.target&&e.tags.CREATOR===action.entityId
    &&e.tags.CREATOR_DBID===frozen[action.cardId].identity.dbfId
    &&['CONTROLLER','ATTACHED','CREATOR','CREATOR_DBID'].every(tag=>current.currentTag(e,tag))
    &&cardFor(e.cardId)?.dbfId===frozen[e.cardId].identity.dbfId)
   .map(e=>({entityId:e.id,cardId:e.cardId,line:e.tagSnapshot.line}))}:{}),
  ...(pair&&ctx?{crossAttackLine:state.parser?.lineNumber,crossAttackAttachments:[...ctx.board,...ctx.shop]
   .filter(e=>e.id===action.target||e.id===action.additionalTarget)
   .flatMap(e=>(e.enchantments||[]).filter(m=>m.cardId===SPIRIT_SWAP_MARK).map(m=>({
    id:m.entityId,targetId:e.id,line:m.tagSnapshot?.line,...spiritSwapAttachment(e,m),
   })))}:{}),
  expected:ctx&&inspect(ctx,action.entityId,action.target,cardFor,cards,action.additionalTarget),watermark:state.parser?.ptlPowerLines,
  ...(action.heroStatsExpected?.marker?{markers:[...state.entities.values()].filter(e=>e.cardId===action.heroStatsExpected.marker)
   .map(e=>({id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,attached:e.tags.ATTACHED,creator:e.tags.CREATOR,
    bound:cardFor(e.cardId)?.dbfId===frozen[e.cardId]?.identity.dbfId&&current.visible(e,{types:['ENCHANTMENT'],zones:['PLAY']})}))}:{}),
  rows:ctx&&['board','shop','hand'].flatMap(z=>(ctx[z]||[]).map(e=>({id:e.id,cardId:e.cardId,owner:e.tags.CONTROLLER,zone:e.tags.ZONE,attack:e.tags.ATK,health:e.tags.HEALTH,
   ...(action.heroStatsExpected?.goldenForm?{thresholdShield:require('./threshold-keywords').knownState(require('./threshold-keywords').inspect(e,ctx))}:{}),
   keywords:Object.fromEntries(keywordTags.map(k=>[k,present(e.tags[k])]))})))};
}
function verifySpiritSwap(e,p,q){
 const used=p.activation?.used===false&&q.activation?.used===true
  ||integer(p.activation?.uses)&&q.activation?.uses===p.activation.uses+1;
 if(!used)return false;
 const fresh=(q.crossAttackAttachments||[]).filter(m=>!(p.crossAttackAttachments||[]).some(old=>old.id===m.id));
 if(!fresh.length)return e.recipients.every(r=>{
  const target=q.rows.find(row=>row.id===r.id);
  return target?.attack===r.attackBefore+r.attackGain&&target.health===r.healthBefore+r.healthGain;
 });
 if(new Set(fresh.map(m=>m.sourceEntityId)).size!==1)return false;
 return e.statSequence.every(s=>{
  const marks=fresh.filter(m=>m.targetId===s.targetId);
  return marks.length===0&&s.attack===0||marks.length===1&&marks[0].bound&&marks[0].sourceEntityId!=null
   &&marks[0].attack===s.attack&&marks[0].line>p.crossAttackLine&&marks[0].line<=q.crossAttackLine;
 });
}
function verify(action,before,after){const e=action.heroStatsExpected,p=before?.heroStatsProof,q=after?.heroStatsProof,
 refund=e?.stickerUses?.expectedRefund??e?.stickerUses?.nominalGoldRefund??0;
 if(action.kind!=='heroPower'||e?.schema!=='hero-current-stats/v1'||action.entityId!==e.sourceEntityId||action.cardId!==e.sourceCardId||action.target!==e.targetId
  ||(e.additionalTargetId??null)!==(action.additionalTarget??null)
  ||!equal(e,p?.expected)||!equal(e.context,p.context)||!equal(e.context,q?.context)||q.actor?.entityId!==e.sourceEntityId||q.actor.cardId!==e.sourceCardId
  ||!Number.isFinite(before.gold)||before.gold!==e.goldBefore||after.gold!==before.gold-e.cost+refund
  ||!integer(p.watermark)||q.watermark<=p.watermark)return false;
 if(e.additionalTargetId!=null&&!verifySpiritSwap(e,p,q))return false;
 if(e.activationBudget&&(p.activation?.uses!==e.activationBudget.usedBefore||q.activation?.uses!==e.activationBudget.usedAfter))return false;
 const keywordAttachment=e.keyword?q.keywordAttachments?.find(mark=>mark.line>p.keywordLine&&mark.line<=q.keywordLine
  &&!p.keywordAttachments?.some(old=>old.entityId===mark.entityId)):null;
 const used=p.activation?.used===false&&q.activation?.used===true
  ||integer(p.activation?.uses)&&q.activation?.uses===p.activation.uses+1;
 if(e.keyword&&integer(p.activation?.uses)&&integer(q.activation?.uses)&&!used&&!keywordAttachment)return false;
 if(e.combatDamage||e.primaryUnchanged){
  if(!used)return false;
  action.heroStatsReceipt={status:e.combatDamage?'confirmed-scheduled-use':'confirmed-use-without-current-primary',sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
   actualDamageConfirmed:false,trainingLabel:false,scope:e.combatDamage
    ?'current power payment/use only; next-combat damage requires actual combat observation'
    :'current power payment/use only; expenditure callbacks have separate receipts'};
 }
 const confirmed=e.recipients.every(r=>{const a=p.rows.find(x=>x.id===r.id),b=q.rows.find(x=>x.id===r.id);
  return a&&b&&a.cardId===r.cardId&&b.cardId===(r.afterCardId??r.cardId)&&a.owner===r.owner&&b.owner===r.owner&&a.zone===r.zone&&b.zone===r.zone
   &&a.attack===r.attackBefore&&a.health===r.healthBefore&&b.attack>=a.attack+r.attackGain&&b.health>=a.health+r.healthGain
   &&(r.keywords||[]).every(k=>a.keywords?.[k.tag]===k.before&&b.keywords?.[k.tag]===k.after)
   &&_reqGoldenHammer().verifyGoldenThreshold(r,a,{...b,divineShield:b.keywords?.DIVINE_SHIELD})
   &&(!r.addedMarker||(q.markers||[]).some(m=>m.bound&&m.attached===r.id&&m.creator===e.sourceEntityId&&m.owner===e.context.playerId
    &&!(p.markers||[]).some(old=>old.id===m.id)));});
 if(confirmed&&e.keyword&&!e.primaryUnchanged)action.heroStatsReceipt={status:'confirmed-keyword',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,targetId:e.targetId,targetCardId:e.targetCardId,
  keyword:e.keyword,duration:e.duration,attachment:keywordAttachment??null};
 return confirmed;
}


function temporaryStatMarks(ctx){
 const zones=['board','shop','hand'],marks=[...(ctx.flags?.temporaryStats??ctx.temporaryStats??[])].map(m=>{
  const zone=zones.find(z=>(ctx[z]||[]).some(e=>sameKeywordCarrier(m,e)));
  return zone&&zone!==m.zone?{...m,zone,
   ...(m.purchaseRetentionUnobserved&&zone!=='shop'?{duration:'unverified-retention'}:{})}:m;}),known=new Set(marks.map(m=>m.key));
 for(const zone of zones)for(const e of ctx[zone]||[])for(const m of e.enchantments||[]){
  if(m.projectionKind==='copied-form')continue;
  if(m.cardId==='BG35_MagicItem_150e'){
   const key='observed:'+m.entityId;if(known.has(key))continue;
   marks.push({key,id:e.id??e.entityId,cardId:e.cardId,zone,enchantmentEntityId:m.entityId,enchantmentCardId:m.cardId,
    sourceCardId:'BG35_MagicItem_150',attack:null,health:null,duration:'unverified-retention',
    reason:'current-turn-shop-buff-expiry-and-purchase-retention-unbound'});known.add(key);continue;
  }
  const rule=temporaryKeywordAttachment(ctx,e,m);
  if(rule?.statSlots){
   const key='observed:'+m.entityId;if(known.has(key))continue;
   const inferred=e.ruleDerivedStatLifetimes?.find(r=>r.gameId===ctx.gameId&&r.observedTurn===ctx.turn&&r.targetId===(e.id??e.entityId)
    &&r.targetCardId===e.cardId&&r.targetOwner===e.tags.CONTROLLER&&r.enchantmentEntityId===m.entityId&&r.enchantmentCardId===m.cardId
    &&r.basis==='confirmed-input-rule-inference'&&r.lifecycleObserved===false);
   if(inferred?.duration==='permanent')continue;
   marks.push({key,id:e.id??e.entityId,cardId:e.cardId,zone,enchantmentEntityId:m.entityId,enchantmentCardId:m.cardId,
    attack:inferred?.duration==='until-next-turn'?inferred.attack:rule.attack,health:inferred?.duration==='until-next-turn'?inferred.health:rule.health,
    duration:inferred?.duration??rule.duration,...(inferred?{inferenceBasis:inferred.basis,sourceReceipt:inferred.actionAttemptId,...(inferred.reason?{reason:inferred.reason}:{})}:rule.reason?{reason:rule.reason}:{})});known.add(key);continue;
  }
  const markId=m.cardId,pair=markId===SPIRIT_SWAP_MARK;if(!pair&&markId!=='TB_BaconShop_HP_018e2')continue;
  const key='observed:'+m.entityId;if(known.has(key))continue;
  const observed=pair?spiritSwapAttachment(e,m):null,
   binding=pair?observed:keywordAttachmentBinding(e,m),bound=binding.bound&&(pair||binding.raw.tags.CONTROLLER===ctx.playerId),
   inferred=observed?.allowsReceiptAmount?e.ruleDerivedStatLifetimes?.find(r=>r.gameId===ctx.gameId&&r.observedTurn===ctx.turn
    &&r.targetId===(e.id??e.entityId)&&r.targetCardId===e.cardId&&r.targetOwner===e.tags.CONTROLLER
    &&r.enchantmentEntityId===m.entityId&&r.enchantmentCardId===markId
    &&r.sourceKind==='heroPower'&&r.sourceCardId===SPIRIT_SWAP
    &&r.basis==='confirmed-input-rule-inference'&&r.lifecycleObserved===false
    &&r.duration==='until-next-turn'&&integer(r.attack)&&integer(r.health)):null;
  const attack=pair?observed.attack??inferred?.attack??null:bound?10:null;
  marks.push({key,id:e.id??e.entityId,cardId:e.cardId,sourceCardId:pair?SPIRIT_SWAP:'TB_BaconShop_HP_018',zone,
   enchantmentEntityId:m.entityId,enchantmentCardId:markId,attack,health:bound?0:null,
   duration:'until-next-turn',...(inferred&&observed.attack===null?{inferenceBasis:inferred.basis,sourceReceipt:inferred.actionAttemptId}
    :attack===null?{reason:pair?'temporary-cross-attack-amount-unobserved':'temporary-stat-attachment-unobserved'}:{})});known.add(key);
 }
 for(const zone of zones)for(const e of ctx[zone]||[])for(const r of e.ruleDerivedStatLifetimes||[])
  if(r.unboundAttachment&&r.gameId===ctx.gameId&&r.observedTurn===ctx.turn&&r.targetId===(e.id??e.entityId)){
   const key='unbound-receipt:'+r.actionAttemptId;if(known.has(key))continue;
   marks.push({key,id:r.targetId,cardId:e.cardId,zone,attack:null,health:null,duration:'unverified-retention',reason:r.reason,sourceReceipt:r.actionAttemptId});known.add(key);
  }
 return marks;
}
// Record only explicitly temporary deltas already resolved by a native
// transition. Do not infer the whole net stat change to be temporary.
function recordTemporaryStatEvents(ctx,events,{sourceEntityId=null,sourceCardId=null}={}){
 const held=temporaryStatMarks(ctx),added=[];
 for(const [i,event]of (events||[]).entries()){
  if(event.temporaryStatKey&&held.some(m=>m.key===event.temporaryStatKey))continue;
  if((event.lifetime??event.duration)!=='until-next-turn'||!integer(event.attack)||!integer(event.health)
   ||event.attack+event.health===0)continue;
  const zone=event.zone??['board','shop'].find(z=>(ctx[z]||[]).some(e=>(e.id??e.entityId)===event.targetId)),
   target=(ctx[zone]||[]).find(e=>(e.id??e.entityId)===event.targetId),actorId=event.sourceEntityId??sourceEntityId,
   actor=[...(ctx.board||[]),...(ctx.hand||[]),...(ctx.heroPowers||[])].find(e=>(e.id??e.entityId)===actorId);
  if(!target)continue;
  added.push({key:event.temporaryStatKey??`native:${actorId}:${held.length}:${i}`,id:event.targetId,
   cardId:target.cardId,zone,sourceCardId:actor?.cardId??sourceCardId,attack:event.attack,health:event.health,duration:'until-next-turn'});
 }
 if(added.length)ctx.flags={...ctx.flags,temporaryStats:[...held,...added]};
 return added;
}
function subtractTemporaryStatLayer(target,mark){
 const {ATK,HEALTH}=target.tags||{};
 if(!sameKeywordCarrier(mark,target)||mark.duration!=='until-next-turn'||![mark.attack,mark.health,ATK,HEALTH].every(integer)
  ||ATK<mark.attack||HEALTH<=mark.health)return null;
 return {...target.tags,ATK:ATK-mark.attack,HEALTH:HEALTH-mark.health};
}
function expireTemporaryStats(ctx){
 const marks=temporaryStatMarks(ctx),unknown=[];
 if(!marks.length)return {status:'modeled',nextState:ctx,unknown,expiredStats:[]};
 const draft={...ctx,board:structuredClone(ctx.board||[]),shop:structuredClone(ctx.shop||[]),
  ...(ctx.hand?{hand:structuredClone(ctx.hand)}:{}),flags:{...ctx.flags,temporaryStats:[]}};
 for(const mark of marks){
  const target=(draft[mark.zone]||[]).find(e=>(e.id??e.entityId)===mark.id);if(!target)continue;
  const tags=subtractTemporaryStatLayer(target,mark);
  if(!tags){unknown.push(mark.reason||'temporary-stat-expiry-unbound:'+mark.id);continue;}
  target.tags=tags;
  if(mark.enchantmentEntityId!=null)target.enchantments=(target.enchantments||[]).filter(e=>e.entityId!==mark.enchantmentEntityId);
  if(target.statBounds)target.statBounds=Object.fromEntries(Object.entries(target.statBounds).map(([axis,b])=>[axis,
   {...b,min:axis==='attack'?target.tags.ATK:target.tags.HEALTH}]));
 }
 if(unknown.length)return {status:'observation-boundary',unknown,parameterGaps:[],expiredStats:[]};
 return {status:'modeled',nextState:draft,unknown,expiredStats:marks.map(m=>m.key)};
}
const hauntedFields=['HauntedCarapaceAttackBonus','HauntedCarapaceHealthBonus'];
function expireHauntedCarapace(before, after, marks) {
 const pair=hauntedFields.map(key=>before.globalInfo?.[key]);
 if(!pair.some(n=>n>0))return {nextState:after};
 if(!pair.every(integer))return {reason:'haunted-carapace-current-axes-unobserved'};
 for(const unit of before.board||[]){
  if(unit.tags?.DORMANT||unit.tags?.CONTROLLER!==before.playerId)continue;
  const parts=marks.filter(m=>sameKeywordCarrier(m,unit)&&m.enchantmentCardId==='BG33_112e'&&
   m.duration==='until-next-turn');
  const total=parts.reduce(([a,h],m)=>[a+m.attack,h+m.health],[0,0]);
  if(!total.every((n,i)=>n===pair[i]))return {reason:'haunted-carapace-recipient-layer-unobserved:'+unit.id};
 }
 // Recipient layers have already been removed by expireTemporaryStats. Clear
 // the owner aura too, so a later deployment does not get the expired bonus.
 return {nextState:{...after,globalInfo:{...after.globalInfo,...Object.fromEntries(hauntedFields.map(key=>[key,0]))}}};
}
function retainedLayerRows(born,fromEntityId,previous,kind){
 const stats=previous.stats.filter(m=>m.id===fromEntityId&&m.duration!=='permanent'),
  keywords=previous.keywords.filter(m=>m.id===fromEntityId&&m.duration!=='permanent'&&!m.permanentLayer
   &&_reqDataObservedValues().present(born.tags[m.keyword])&&!intrinsicKeyword(born,m.keyword));
 const zone=born.tags.ZONE==='HAND'?'hand':'board',statRows=stats.map(m=>({...m,key:`${kind}-retained:${born.id}:${m.key}`,id:born.id,cardId:born.cardId,zone,
  duration:'unverified-retention',retainedFromEntityId:fromEntityId,reason:`${kind}-retained-stat-duration-unobserved`})),
  keywordRows=keywords.map(m=>({...m,id:born.id,cardId:born.cardId,zone,duration:'unverified-retention',
   retainedFromEntityId:fromEntityId,beforeKeyword:false,reason:`${kind}-retained-keyword-duration-unobserved`}));
 for(const row of [...statRows,...keywordRows]){delete row.enchantmentEntityId;delete row.sourceReceipt;}
 return {stats:statRows,keywords:keywordRows};
}
function carryRetainedLayers(ctx,born,fromEntityId,previous,kind){
 const {stats:statRows,keywords:keywordRows}=retainedLayerRows(born,fromEntityId,previous,kind);
 if(statRows.length||keywordRows.length)ctx.flags={...ctx.flags,
  ...(statRows.length?{temporaryStats:[...temporaryStatMarks(ctx),...statRows]}:{}),
  ...(keywordRows.length?{temporaryHeroKeywords:[...temporaryKeywordMarks(ctx),...keywordRows]}:{})};
 return {stats:statRows,keywords:keywordRows};
}
function carryRetainedRebornLayers(ctx,born,fromEntityId,previous){return carryRetainedLayers(ctx,born,fromEntityId,previous,'reborn');}
function expireTurnEffects(ctx,{cards}={}){
 const keywordMarks=temporaryKeywordMarks(ctx),unknownKeywords=keywordMarks.filter(m=>(ctx[m.zone]||[]).some(e=>e.id===m.id
  &&!intrinsicKeyword(e,m.keyword,m)&&_reqDataObservedValues().present(e.tags[m.keyword])
  &&(m.duration==='unverified-retention'||!sameKeywordCarrier(m,e))));
 if(unknownKeywords.length)return {status:'observation-boundary',unknown:unknownKeywords.map(m=>m.reason||'temporary-keyword-expiry-unbound:'+m.id),parameterGaps:[],expiredStats:[]};
 const heldStats=temporaryStatMarks(ctx),nativeHandled=new Set();let keywordState={...ctx};
 if(cards&&keywordMarks.length){
  const draft=require('./state-semantics').makeSearchState(ctx);
  const {KEYS,keysForBuild}=require('../data/current-bonus-keywords');
  const nativeKeywords=new Set([...KEYS,...keysForBuild(ctx.game?.clientBuild??ctx.clientBuild)]);
  for(const mark of keywordMarks){
   const key=mark.id+':'+mark.keyword,target=(draft[mark.zone]||[]).find(e=>sameKeywordCarrier(mark,e));
   if(nativeHandled.has(key)||!target||mark.duration==='unverified-retention'||intrinsicKeyword(target,mark.keyword,mark)
    ||!present(target.tags[mark.keyword])||!nativeKeywords.has(mark.keyword))continue;
   const r=shared.project(draft,target,{cards,projectedOrder:true,primaryKeyword:{targetId:mark.id,targetZone:mark.zone.toUpperCase(),keyword:mark.keyword,value:false}});
   if(r.status!=='modeled')return {status:'observation-boundary',unknown:[r.reason],parameterGaps:[],expiredStats:[]};
   nativeHandled.add(key);
  }
  keywordState=draft;
 }
 const withoutKeywords=expireTemporaryKeywords(keywordState,{nativeHandled});
 if(heldStats.length)withoutKeywords.flags={...withoutKeywords.flags,temporaryStats:heldStats};
 const stats=expireTemporaryStats(withoutKeywords);if(stats.status!=='modeled')return stats;
 const haunted=expireHauntedCarapace(ctx,stats.nextState,heldStats);
 if(haunted.reason)return {status:'observation-boundary',unknown:[haunted.reason],parameterGaps:[],expiredStats:[]};
 const forms=_reqGoldenHammer().expireTemporaryForms(haunted.nextState,{cards});
 if(forms.status!=='modeled')return {...forms,expiredStats:stats.expiredStats};
 const nextState=require('./tavern-cast-parameters').markCastTargets(
   require('./hand-transform-lifecycle').nextTurn(require('../data/current-spellcraft').nextTurn(forms.nextState),{cards})),
  start=require('./quest-start-growth');
 if(cards)require('./tribal-battlecry').resetBalladistsForRecruit(nextState,id=>cards.getCard(id,false));
 const turnGold=require('./season15/turn-gold-spend'),goldSpendKnown=Number.isSafeInteger(nextState.globalInfo?.[turnGold.FIELD]);
 nextState.globalInfo={...nextState.globalInfo,ElementalsPlayedThisTurn:0,TavernSpellsCastThisTurn:0};
 nextState.globalInfoKnownFields=[...new Set([...(nextState.globalInfoKnownFields||[]),'ElementalsPlayedThisTurn','TavernSpellsCastThisTurn'])];
 require('./season15/timewarp-end-growth').resetNalaa(nextState);
 const expires=mark=>mark.duration==='until-next-turn'&&mark.durationStatus==='bound-card-rule';
 for(const zone of ['board','hand']) nextState[zone]=nextState[zone].map(unit=>unit.enchantments?.some(expires)
  ?{...unit,enchantments:unit.enchantments.filter(mark=>!expires(mark))}:unit);
 if(goldSpendKnown)nextState.globalInfo[turnGold.FIELD]=0;
 if(cards&&start.hasStartEffects(nextState)){
  const r=start.forecastCycle(nextState,{cards});
  if(r.status!=='modeled'||r.unpriced?.length)return {status:'observation-boundary',unknown:r.unpriced?.length?r.unpriced:r.unknown??['start-turn-hand-selection-unobserved'],
   expiredStats:stats.expiredStats};
  return {...forms,nextState:r.nextState,startEvents:r.events,expiredStats:stats.expiredStats};
 }
 return {...forms,nextState,expiredStats:stats.expiredStats};
}
function expireTemporaryKeywords(ctx,{nativeHandled=new Set()}={}){
 const marks=temporaryKeywordMarks(ctx),combatMarks=ctx.flags?.temporaryHeroCombatMarkers??(ctx.board||[]).flatMap(e=>
  (e.enchantments||[]).filter(m=>Object.values(COMBAT_MARKERS).includes(m.cardId)).map(m=>({id:e.id,cardId:e.cardId,marker:m.cardId})));
 if(!marks.length&&!combatMarks.length)return ctx;
 const unresolved=marks.filter(m=>m.duration==='unverified-retention'
  &&(ctx[m.zone]||[]).some(e=>sameKeywordCarrier(m,e)&&!intrinsicKeyword(e,m.keyword,m)));
 const next={...ctx,flags:{...ctx.flags,temporaryHeroKeywords:unresolved,temporaryHeroCombatMarkers:[]},temporaryHeroKeywords:unresolved};
 for(const zone of ['board','shop','hand'])if(zone!=='hand'||ctx.hand)next[zone]=(ctx[zone]||[]).map(e=>{
  const own=marks.filter(m=>m.duration!=='unverified-retention'&&m.zone===zone&&sameKeywordCarrier(m,e));return own.length?
   {...e,tags:{...e.tags,...Object.fromEntries(own.filter(m=>!nativeHandled.has(m.id+':'+m.keyword)&&!intrinsicKeyword(e,m.keyword,m)).map(m=>[m.keyword,0]))},
    enchantments:(e.enchantments||[]).filter(a=>!own.some(m=>m.enchantmentEntityId!=null&&a.entityId===m.enchantmentEntityId))}:e;
 }).map(e=>{const own=combatMarks.filter(m=>m.id===e.id&&m.cardId===e.cardId);return own.length?
  {...e,enchantments:(e.enchantments||[]).filter(m=>!own.some(o=>o.marker===m.cardId))}:e;
 });return next;
}
function growthRecipients(action){
 const e=action?.heroStatsExpected;
 if(action?.kind!=='heroPower'||!['TB_BaconShop_HP_001','TB_BaconShop_HP_702','TB_BaconShop_HP_051','BG26_HERO_102p','BG26_HERO_102p2'].includes(action.cardId)
  ||e?.schema!=='hero-current-stats/v1'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.targetId!==action.target||e.keyword||e.marker||e.goldenForm)return [];
 return (e.recipients||[]).filter(r=>r.zone==='PLAY'&&r.owner===e.context?.playerId
  &&[r.attackGain,r.healthGain].every(integer)&&r.attackGain+r.healthGain>0)
  .map(r=>({entityId:r.id,cardId:r.cardId,zone:'board',attack:r.attackGain,health:r.healthGain}));
}
module.exports={IDS,KEYWORDS,COMBAT_MARKERS,COMBAT_DAMAGE,DEFERRED_TWO_TARGET_IDS,sourceBinding,inspect,forecastTwoTarget,buildCandidates,deploymentTargetCandidates,validateAction,capture,verify,temporaryKeywordMarks,temporaryStatMarks,subtractTemporaryStatLayer,recordTemporaryStatEvents,expireTemporaryStats,expireTurnEffects,expireTemporaryKeywords,growthRecipients,statAttachmentIds,currentStatAttachment,intrinsicKeyword,attachedPermanentKeyword,carryRetainedRebornLayers,carryRetainedLayers,retainedLayerRows,reconcileRetainedLayer};
