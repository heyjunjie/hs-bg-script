'use strict';
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _modUtil = require('node:util');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modDataCardCatalog = require('../data/card-catalog.json');
const _reqDeitySpellSource = () => require('./deity-spell-source');
const _reqDataCastGrowthSource = () => require('../data/cast-growth-source');
const _reqBattlecryRepeat = () => require('./battlecry-repeat');
const _reqStateSemantics = () => require('./state-semantics');

const HAMMER = 'BG24_Reward_719t';
const ALCHEMY = 'BG26_813t';
const MOTHER_EYE = 'EBG_Spell_017';
const TIMEWARP_GILDING = 'BG34_Treasure_955';
const isTargetedGoldenSpell = id => id === MOTHER_EYE || id === TIMEWARP_GILDING;
const GOLDEN_BATTLECRIES=new Map([['BG25_034',{maxTier:6}],['BG32_231',{maxTier:4,race:'PIRATE'}]]);
const permanentSource=id=>id===ALCHEMY||isTargetedGoldenSpell(id)||id==='TB_BaconShop_HP_046'||GOLDEN_BATTLECRIES.has(id);
const { mindflayerStats } = require('./deity-state');
const { hooktailAttack, spellTriggerSource } = require('./spell-trigger-source');
function goldenThresholdExpected(before,after,ctx){
 const threshold=require('./threshold-keywords'),a=threshold.knownState(threshold.inspect(before,ctx)),b=threshold.knownState(threshold.inspect(after,ctx));
 return a&&b?{before:a,after:b,divineShield:!!after.tags.DIVINE_SHIELD}:null;
}
function verifyGoldenThreshold(primary,before,after){
 const expected=primary?.thresholdShield;if(!expected)return true;
 const threshold=require('./threshold-keywords'),equal=_modUtil.isDeepStrictEqual;
 return equal(expected.before,threshold.knownState(before?.thresholdShield))
  &&equal(expected.after,threshold.knownState(after?.thresholdShield))
  &&(!expected.divineShield||after?.divineShield===true);
}

function goldenPair(unit, cards) {
  if (!unit?.cardId || unit.tags?.CARDTYPE !== 'MINION' || unit.tags.ZONE !== 'PLAY'
    || Number(unit.tags.PREMIUM) === 1 || /_G$|^TB_BaconUps_/.test(unit.cardId)) return null;
  const normal = cards?.getCard?.(unit.cardId, false);
  const golden = cards?.getCard?.(normal?.battlegroundsPremiumDbfId, false)
    ||cards?.getCard?.(_modDataCardCatalog.records[unit.cardId]?.identity.goldenId,false);
  if (!normal || !golden || normal.id !== unit.cardId || normal.premium
    || [normal,golden].some(c=>!require('./copy-eligibility').battlegroundMinionDefinition(c))
    || normal.type !== 'Minion' || golden.type !== 'Minion' || golden.premium !== true
    || !Number.isInteger(normal.dbfId) || !Number.isInteger(golden.dbfId)
    || normal.battlegroundsPremiumDbfId !== golden.dbfId
    || golden.battlegroundsNormalDbfId !== normal.dbfId
    || ![normal.attack, normal.health, golden.attack, golden.health,
      unit.tags.ATK, unit.tags.HEALTH].every(n => Number.isFinite(n) && n >= 0)
    || unit.tags.HEALTH <= 0) return null;
  return { normal, golden };
}

// Conditional ranking evidence only. The spell does not replay a Battlecry,
// double existing enchantments, or guarantee future purchases/casts. Even the
// known engine's next cast must be observed after the golden form arrives.
function availableKnownCastRows(ctx, brain) {
  if (!Number.isFinite(ctx.recruitRemainingMs)) return [];
  const duration = Math.max(1200, brain.actionDuration?.('play') || 1200);
  const timeBudget = Math.max(0, Math.floor((ctx.recruitRemainingMs - duration - 2000) / duration));
  const { effectProfile } = require('../data/effects');
  const known=(ctx.hand || []).filter(spell => {
    if (spell.cardId === HAMMER || spell.tags?.ZONE !== 'HAND'
      || spellTriggerSource(spell, id => brain.card(id)) !== 'tavern') return false;
    const profile = effectProfile(spell.cardId, brain.cards);
    return profile?.executionReady !== false && (profile?.effect?.kind === 'stats-all-friendly'
      || profile?.effect?.kind === 'stats' && profile.steps?.length === 2
        && !profile.effect.scalesWithTavernEffects && !profile.effect.scalesWithTavernSpellBuff);
  }).filter(e=>Number.isSafeInteger(e.tags?.COST)&&e.tags.COST>=0).sort((a,b)=>a.tags.COST-b.tags.COST),ready=[];
  let gold=Number.isFinite(ctx.gold)&&ctx.gold>=0?ctx.gold:0;
  for(const spell of known){if(ready.length>=timeBudget)break;if(spell.tags.COST>gold)continue;gold-=spell.tags.COST;ready.push(spell);}
  return ready;
}
const availableKnownCasts=(ctx,brain)=>availableKnownCastRows(ctx,brain).length;

function chooseGoldenHammerTarget({ targets, ctx, brain,sourceCardId=HAMMER }) {
  if (!permanentSource(sourceCardId)&&brain.experiment?.temporaryGolden === false) return {
    target: null, supported: false, reason: '已关闭金锤临时变金策略' };
  const controller = ctx.hand?.find(e => e.cardId === sourceCardId)?.tags?.CONTROLLER
    ?? ctx.board?.find(e => targets.includes(e.id))?.tags?.CONTROLLER;
  const casts = availableKnownCasts(ctx, brain);
  const candidates = (ctx.board || []).flatMap(unit => {
    if (!targets.includes(unit.id) || !Number.isInteger(controller)
      || unit.tags?.CONTROLLER !== controller) return [];
    if(sourceCardId==='BG25_044t'){
      const types=require('../data/current-effective-races').read(unit,ctx,id=>brain.card(id));
      if(unit.cardId==='BG25_044'||!types?.races.some(r=>['PIRATE','NAGA','ALL'].includes(r)))return [];
    }
    const pair = goldenPair(unit, brain.cards);
    if (!pair) return [];
    const goldenUnit = { ...unit, cardId: pair.golden.id, tags: { ...unit.tags,
      TAG_SCRIPT_DATA_NUM_1: pair.golden.tags?.TAG_SCRIPT_DATA_NUM_1,
      TAG_SCRIPT_DATA_NUM_2: pair.golden.tags?.TAG_SCRIPT_DATA_NUM_2 } };
    const normalMind = mindflayerStats(unit, id => brain.card(id));
    const deity=_reqDeitySpellSource(),futureMind=deity.definitionMatches(pair.golden.id,pair.golden)
      ?deity.RULES[pair.golden.id]?.pair:null,
      goldenMind=futureMind?{attack:futureMind[0],health:futureMind[1]}:pair.golden.dbfId==null?mindflayerStats(goldenUnit,id=>brain.card(id)):null;
    const normalHook = hooktailAttack(unit, id => brain.card(id));
    const literal=_reqDataCastGrowthSource(),hookRule=literal.rules[pair.golden.id],
      goldenHook=hookRule?.kind==='hooktail'&&literal.definitionMatches(pair.golden.id,pair.golden)
       &&normalHook===pair.normal.tags?.TAG_SCRIPT_DATA_NUM_1*(literal.rules[pair.normal.id]?.triggers??1)
       ?pair.golden.tags.TAG_SCRIPT_DATA_NUM_1*hookRule.triggers:pair.golden.dbfId==null?hooktailAttack(goldenUnit,id=>brain.card(id)):null;
    const engine = normalMind && goldenMind ? { kind: 'mindflayer-self-growth',
      attack: goldenMind.attack - normalMind.attack, health: goldenMind.health - normalMind.health }
      : normalHook != null && goldenHook != null ? { kind: 'hooktail-board-attack',
        attack: (goldenHook - normalHook) * ctx.board.length, health: 0 } : null;
    const printedStatDelta = Math.max(0, pair.golden.attack - pair.normal.attack)
      + Math.max(0, pair.golden.health - pair.normal.health);
    const conditionalEngineStatGain = engine ? casts * Math.max(0, engine.attack + engine.health) : 0;
    const value = Math.min(0.6, printedStatDelta * 0.12) + conditionalEngineStatGain * 0.12;
    return [{ entityId: unit.id, cardId: unit.cardId, goldenCardId: pair.golden.id,
      printedStatDelta, availableKnownCasts: casts, engine, conditionalEngineStatGain, value }];
  }).sort((a, b) => b.value - a.value || a.entityId - b.entityId);
  const permanent=permanentSource(sourceCardId),policy=permanent?'friendly-permanent-golden':'friendly-temporary-golden';
  if (!candidates.length) return { target: null, supported: false,
    reason: '变金效果没有当前规则可确认的普通友方合法目标',
    audit: { cardId: sourceCardId, policy, candidates: [] } };
  const best = candidates[0];
  const duration=permanent?'permanent':'until-next-turn';
  return { target: best.entityId, supported: true,
    goldenExpected: { targetEntityId: best.entityId, targetCardId: best.cardId,
      goldenCardId: best.goldenCardId, duration },
    audit: { cardId: sourceCardId, policy, selectedTarget: best.entityId,
      duration, value: best.value, candidates,
      valueBasis: 'bounded-printed-form-and-conditional-current-turn-engine',
      boundary: permanent?'permanent-golden-form-requires-fresh-options':'temporary-golden-form-requires-fresh-options',
      unknown: ['实际变金属性与附魔', '变金后的新合法选项', '其他施法触发', '跨回合保留效果'] } };
}
function projectGoldenForm(draft,source,targetId,cards,{random=null,targetZone='BOARD'}={}){
 const zone=targetZone==='SHOP'?'shop':'board',target=draft[zone].find(e=>e.id===targetId),pair=goldenPair(target,cards);
 if(!pair)return {status:'observation-boundary',reason:'current-golden-pair-unbound'};
 const result=require('./sdk-end-turn').project(draft,source,{cards,projectedOrder:true,random,
  primaryGolden:{targetId,targetZone,targetCardId:target.cardId,goldenCardId:pair.golden.id}});
 const repeatRule=cardId=>{
  const battlecry=_reqBattlecryRepeat().battlecryRepeatRule(cardId);
  if(battlecry)return {...battlecry,trigger:'battlecry'};
  const end=require('./end-turn-trinket').endTurnRepeatRule(cardId);
  return end?{...end,trigger:'end-of-turn'}:null;
 },old=repeatRule(pair.normal.id),next=repeatRule(pair.golden.id);
 if(result.status==='modeled'&&old&&next){
  const projected=draft[zone].find(e=>e.id===targetId);
  // Card form implies its static passive text. Keep original observation
  // provenance untouched; this annotation exists only in projected state.
  projected.tags={...projected.tags,CARDTEXT:pair.golden.text};projected.cardText=pair.golden.text;
  projected.forecastDefinition={kind:'static-golden-repeat',trigger:next.trigger,normalCardId:pair.normal.id,goldenCardId:pair.golden.id,
   beforeSourceCount:old.count,afterSourceCount:next.count};
  return {...result,staticRepeatContinuation:true};
 }
 return result;
}
function forecastGoldenBattlecry(ctx,source,targetId,cards){
 const rule=GOLDEN_BATTLECRIES.get(source?.cardId),f=_modDataCardCatalog.records[source?.cardId],
  c=source&&cards.getCard(source.cardId,false),target=ctx.board.find(e=>e.id===targetId),current=_reqDataCurrentVisibleState();
 if(!rule||c?.dbfId!==f?.identity.dbfId||c.text!==f.printed.templateText||!current.visible(source,{types:['MINION'],zones:['HAND']})
  ||source.tags.CONTROLLER!==ctx.playerId||!ctx.hand.some(e=>e.id===source.id&&e.cardId===source.cardId)
  ||require('../data/current-activity').read(source,'SILENCED').value!==false
  ||!target||target.tags.CONTROLLER!==ctx.playerId||!current.visible(target,{types:['MINION'],zones:['PLAY']})
  ||!Number.isSafeInteger(target.tags.TECH_LEVEL)||target.tags.TECH_LEVEL<1||target.tags.TECH_LEVEL>rule.maxTier)return null;
 if(rule.race){const r=require('../data/current-effective-races').read(target,ctx,id=>cards.getCard(id,false));
  if(!r?.races.some(r=>r===rule.race||r==='ALL'))return null;
 }
 const pair=goldenPair(target,cards);if(!pair)return null;
 const draft=_reqStateSemantics().makeSearchState(ctx);
 draft.hand=draft.hand.filter(e=>e.id!==source.id);
 // Preview only the existing golden target. The common play transition owns
 // source deployment, so this same binding also exists before a full-board sale.
 const result=projectGoldenForm(draft,source,targetId,cards);
 return result.status==='modeled'?{draft,pair,rule,staticRepeatContinuation:result.staticRepeatContinuation===true,
  repeatConsumed:_reqBattlecryRepeat().battlecryRepeats(ctx,id=>cards.getCard(id,false),{source}).consumed}:null;
}
function battlecryCandidates({action,entity,ctx,brain,durationMs}){
 if(!GOLDEN_BATTLECRIES.has(entity.cardId))return [];
 return [...new Set(action.targets||[])].flatMap(targetId=>{
  const cache=new WeakMap(),forecast=node=>{if(!cache.has(node))cache.set(node,forecastGoldenBattlecry(node,
   node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId),targetId,brain.cards));return cache.get(node);};
  const bind=node=>{const r=forecast(node),before=node.board.find(e=>e.id===targetId),after=r?.draft.board.find(e=>e.id===targetId),
   thresholdShield=after&&goldenThresholdExpected(before,after,node);
   return after?{...action,cardId:entity.cardId,target:targetId,position:node.board.length,
    goldenExpected:{mode:'battlecry',duration:'permanent',targetEntityId:targetId,targetCardId:before.cardId,goldenCardId:after.cardId,
     primary:{schema:'current-golden-primary/v1',sourceKind:'minion-battlecry',context:_reqSpellRuntimeContext().stamp(node),
      sourceEntityId:entity.id,sourceCardId:entity.cardId,cost:0,maxTier:r.rule.maxTier,...(r.rule.race?{race:r.rule.race}:{}),
      ...(r.repeatConsumed.length?{repeatConsumed:r.repeatConsumed}:{}),
      ...(r.staticRepeatContinuation?{staticRepeatContinuation:true}:{}),
      ...(thresholdShield?{thresholdShield}:{}),
      beforeAttack:before.tags.ATK,beforeHealth:before.tags.HEALTH,attack:after.tags.ATK,health:after.tags.HEALTH,
      scope:'same native golden primary/aura lifecycle; permanent form, no earned triple reward; new counters require observation'}},
    growthRouteIds:['current-golden-primary'],reason:'部署变金战吼：按当前合法目标比较永久金色形态与实际战力，到账后重算'}:null;};
  const initial=bind(ctx);if(!initial)return [];
  const continuing=initial.goldenExpected.primary.staticRepeatContinuation===true;
  return [{action:initial,actionForState:bind,handEntity:entity.id,addBoard:entity,cost:0,utility:0,durationMs,terminal:!continuing,
   terminalForState:node=>forecast(node)?.staticRepeatContinuation!==true,
   ...(continuing?{operatingTemporary:true}:{modelBoundary:'golden-minion-battlecry-requires-fresh-observation'}),growthRouteIds:['current-golden-primary'],
   validate:node=>!!bind(node),apply:(draft,node)=>{
    const source=node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId);
    return !!source&&projectGoldenForm(draft,source,targetId,brain.cards).status==='modeled';
   }}];
 });
}
function goldenSpellDefinitionBound(source,card){
 const records=source?.cardId===TIMEWARP_GILDING
  ?require('../data/season-card-data').seasonCardData(card?.clientBuild)?.catalog.records
  :_modDataCardCatalog.records;
 const facts=records?.[source?.cardId];
 return !!facts&&card?.id===source.cardId&&card.dbfId===facts.identity.dbfId&&card.text===(facts.printed.templateText??facts.printed.text);
}
function forecastGoldenSpell(ctx,source,targetId,cards){
 const stamp=_reqSpellRuntimeContext().stamp(ctx);
 if(![HAMMER,'BG25_044t',ALCHEMY,MOTHER_EYE,TIMEWARP_GILDING].includes(source?.cardId)||!stamp
  ||!goldenSpellDefinitionBound(source,cards.getCard(source.cardId,false))||source.tags.CONTROLLER!==ctx.playerId
  ||!ctx.hand.some(e=>e.id===source.id&&e.cardId===source.cardId)
  ||!_reqDataCurrentVisibleState().visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']}))return null;
 if(source.cardId===TIMEWARP_GILDING){
  const current=_reqDataCurrentVisibleState(),target=ctx.board.find(e=>e.id===targetId);
  if(ctx.mode!=='solo'||![258741,260747].includes(ctx.game?.clientBuild??ctx.clientBuild)
   ||source.tags.COST!==0||!current.currentTag(source,'COST')||target?.tags.CONTROLLER!==ctx.playerId
   ||!current.visible(target,{types:['MINION'],zones:['PLAY']})||target.tags.DORMANT===1)return null;
 }
 if(source.cardId===MOTHER_EYE){
  const target=ctx.board.find(e=>e.id===targetId),tier=target?.tags.TECH_LEVEL??cards.getCard(target?.cardId,false)?.techLevel;
  if(target?.tags.CONTROLLER!==ctx.playerId||!Number.isInteger(tier)||tier<1||tier>4)return null;
 }
 const draft=_reqStateSemantics().makeSearchState(ctx);draft.hand=draft.hand.filter(e=>e.id!==source.id);
 const r=projectGoldenForm(draft,source,targetId,cards);return r.status==='modeled'?{draft,result:r}:null;
}
function spellCandidates({action,entity,selected,ctx,brain,durationMs}){
 const targets=selected.audit?.candidates||[],initials=targets.map(row=>({row,forecast:forecastGoldenSpell(ctx,entity,row.entityId,brain.cards)}))
  .filter(x=>x.forecast);
 if(!initials.length)return null;
 const spellCost=source=>source.cardId===MOTHER_EYE?0:(source.tags.COST??0);
 const cost=spellCost(entity);if(!Number.isSafeInteger(cost)||cost<0||cost>ctx.gold)return [];
 return initials.map(({row,forecast})=>{
  const permanent=permanentSource(entity.cardId),before=ctx.board.find(e=>e.id===row.entityId),after=forecast.draft.board.find(e=>e.id===row.entityId),
   initial={targetEntityId:row.entityId,targetCardId:row.cardId,goldenCardId:row.goldenCardId,duration:permanent?'permanent':'until-next-turn',
    primary:{schema:'current-golden-primary/v1',context:_reqSpellRuntimeContext().stamp(ctx),sourceEntityId:entity.id,sourceCardId:entity.cardId,cost,
     beforeAttack:before.tags.ATK,beforeHealth:before.tags.HEALTH,attack:after.tags.ATK,health:after.tags.HEALTH,
     scope:'fixed SDK primary and aura callbacks; actual new form/counters require observation; no triple reward',
     ...(permanent?{unpriced:['cast-callbacks-require-fresh-observation']}: {})}},
   bind=node=>{
    const source=node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId),r=source&&forecastGoldenSpell(node,source,row.entityId,brain.cards),
     target=node.board.find(e=>e.id===row.entityId),gold=r?.draft.board.find(e=>e.id===row.entityId),
     thresholdShield=gold&&goldenThresholdExpected(target,gold,node);
    return r&&spellCost(source)===cost&&node.gold>=cost?{...action,target:row.entityId,goldenExpected:{...initial,primary:{...initial.primary,
     context:_reqSpellRuntimeContext().stamp(node),beforeAttack:target.tags.ATK,beforeHealth:target.tags.HEALTH,attack:gold.tags.ATK,health:gold.tags.HEALTH,
     ...(thresholdShield?{thresholdShield}:{})}},
     reason:'按固定SDK比较真实变金属性与光环，不重复加分；新形态到账后重新规划'}:null;
   };
  return {action:bind(ctx),actionForState:bind,handEntity:entity.id,cost,utility:0,durationMs,terminal:true,
   modelBoundary:permanent?'golden-form-and-cast-callbacks-require-fresh-observation':'temporary-golden-form-requires-fresh-options',growthRouteIds:['current-golden-primary'],
   validate:node=>!!bind(node),apply:(draft,node)=>{
    const source=node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId);
    if(!source||projectGoldenForm(draft,source,row.entityId,brain.cards).status!=='modeled')return false;
    if(permanent){draft.flags={...draft.flags,goldenSpellCallbacksObservationRequired:true};return true;}
    draft.flags={...draft.flags,temporaryGoldenForms:[...(draft.flags?.temporaryGoldenForms||[]),
     {id:row.entityId,normalCardId:row.cardId,goldenCardId:row.goldenCardId,sourceCardId:entity.cardId,duration:'until-next-turn',
      normalParameters:Object.fromEntries(Array.from({length:6},(_,i)=>['TAG_SCRIPT_DATA_NUM_'+(i+1),
       require('../data/current-script-slots').read(node.board.find(e=>e.id===row.entityId),i+1).value]))}]};return true;
   }};
 });
}
function validateAction(state,action,cardFor,cards=null){
 const e=action.goldenExpected?.primary;if(!e)return true;
 const battlecry=GOLDEN_BATTLECRIES.has(action.cardId);
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),source=ctx?.hand.find(s=>s.id===action.entityId&&s.cardId===action.cardId),
  before=ctx?.board.find(t=>t.id===action.target),result=source&&(battlecry?forecastGoldenBattlecry:forecastGoldenSpell)(ctx,source,action.target,cards??{getCard:cardFor}),
  after=result?.draft.board.find(t=>t.id===action.target);
 return !!after&&e.schema==='current-golden-primary/v1'&&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId
  &&(![ALCHEMY,MOTHER_EYE,TIMEWARP_GILDING].includes(action.cardId)||action.goldenExpected.duration==='permanent'
    &&_modUtil.isDeepStrictEqual(e.unpriced,['cast-callbacks-require-fresh-observation']))
  &&(battlecry?e.sourceKind==='minion-battlecry'&&e.cost===0&&action.goldenExpected.duration==='permanent'
    &&e.maxTier===result.rule.maxTier&&(e.race??null)===(result.rule.race??null)
    &&!!e.staticRepeatContinuation===!!result.staticRepeatContinuation
    &&_modUtil.isDeepStrictEqual(e.repeatConsumed??[],result.repeatConsumed):(action.cardId===MOTHER_EYE?0:source.tags.COST??0)===e.cost)&&ctx.gold>=e.cost
  &&_modUtil.isDeepStrictEqual(e.context,_reqSpellRuntimeContext().stamp(ctx))
  &&before.cardId===action.goldenExpected.targetCardId&&after.cardId===action.goldenExpected.goldenCardId
  &&before.tags.ATK===e.beforeAttack&&before.tags.HEALTH===e.beforeHealth&&after.tags.ATK===e.attack&&after.tags.HEALTH===e.health
  &&(!e.thresholdShield||_modUtil.isDeepStrictEqual(e.thresholdShield,goldenThresholdExpected(before,after,ctx)));
}
function captureEye(state,action,cardFor){
 const source=state.entities.get(action.entityId),target=state.entities.get(action.target),
  use=require('./hand-known-spells').captureHandUse(state,action,cardFor);
 const handBound=source?.cardId===action.cardId&&isTargetedGoldenSpell(action.cardId)&&source.tags.CONTROLLER===use.context?.playerId
  &&goldenSpellDefinitionBound(source,cardFor?.(action.cardId))
  &&_reqDataCurrentVisibleState().visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']});
 return {use:{...use,handBound},change:target?.targetedGoldenChange??null};
}
function verifyEye(action,before,after){
 delete action.goldenSpellReceipt;
 const e=action.goldenExpected,p=before?.goldenEyeProof,q=after?.goldenEyeProof,change=q?.change,
  a=before?.targetEntity,b=after?.targetEntity;
 if(e?.duration!=='permanent'||e.targetEntityId!==action.target||e.primary?.sourceEntityId!==action.entityId
  ||e.primary.sourceCardId!==action.cardId||!isTargetedGoldenSpell(action.cardId)||!p||!change||change.sourceEntityId!==action.entityId
  ||change.owner!==e.primary.context?.playerId||change.changedController!==change.owner||change.changedInZone!=='PLAY'
  ||change.frameLine<=p.use.line||change.line<=change.frameLine||change.line>q.use.line
  ||a?.id!==action.target||b?.id!==a.id||a.controller!==change.owner||b.controller!==a.controller
  ||a.zone!=='PLAY'||b.zone!=='PLAY'||Number(a.premium)===1||Number(b.premium)!==1
  ||a.cardId!==e.targetCardId||b.cardId!==e.goldenCardId||change.from!==a.cardId||change.to!==b.cardId
  ||action.cardId===TIMEWARP_GILDING&&(after.entity?.zone!=='GRAVEYARD'||before.gold!==after.gold)
  ||!verifyGoldenThreshold(e.primary,a,b))return false;
 const closedPrimary=action.cardId===TIMEWARP_GILDING&&!q.use.openFrameIds?.includes(change.frameId)
  ?frame=>frame.frameId===change.playFrameId:null;
 if(!require('./hand-known-spells').verifyHandUse(action,e.primary,p.use,q.use,before,after,closedPrimary))return false;
 action.goldenSpellReceipt={sourceEntityId:action.entityId,change:{entityId:a.id,from:a.cardId,to:b.cardId},
  attack:b.attack,health:b.health,duration:'permanent'};
 return true;
}
function deploymentTargetCandidates({brain,ctx,candidates,durationMs}){
 const shared=require('./planning-state'),targets=shared.observedDeployments(ctx,candidates),out=[];
 for(const entity of ctx.hand||[]){
  if(![HAMMER,'BG25_044t',ALCHEMY].includes(entity.cardId))continue;
  const cost=entity.tags.COST??0;if(!Number.isSafeInteger(cost)||cost<0)continue;
  for(const target of targets.values()){
   const action={kind:'play',entityId:entity.id,cardId:entity.cardId,target:target.id,targets:[target.id],forecastOnly:true,
    reason:'先部署已观察到的随从，再比较持有的变金法术；实际形态到账后重算'};
   out.push(shared.afterDeploymentCandidate({ctx,target,action,cost,durationMs,handEntity:entity.id,build:node=>{
    const source=node.hand.find(e=>e.id===entity.id&&e.cardId===entity.cardId);if(!source)return null;
    const selected=chooseGoldenHammerTarget({targets:[target.id],ctx:node,brain,sourceCardId:source.cardId});
    return selected.supported?spellCandidates({action,entity:source,selected,ctx:node,brain,durationMs})?.[0]:null;
   }}));
  }
 }
 return out;
}
function verifyGoldenBattlecry(action,before,after){
 const e=action.goldenExpected,primary=e?.primary,a=before.entity,b=after.entity,x=before.targetEntity,y=after.targetEntity;
 const confirmed=GOLDEN_BATTLECRIES.has(action.cardId)&&e.mode==='battlecry'&&e.duration==='permanent'&&primary?.sourceKind==='minion-battlecry'
  &&_reqSpellRuntimeContext().receiptMatches(primary.context,before,after,{required:true})
  &&a?.id===action.entityId&&b?.id===a.id&&a.cardId===action.cardId&&b.cardId===a.cardId&&a.zone==='HAND'&&b.zone==='PLAY'
  &&a.controller===primary.context.playerId&&b.controller===a.controller
  &&after.boardMinions.length===before.boardMinions.length+1&&after.boardMinions.some(r=>r.id===a.id)
  &&x?.id===action.target&&y?.id===x.id&&x.cardId===e.targetCardId&&y.cardId===e.goldenCardId
  &&x.controller===a.controller&&y.controller===a.controller&&x.zone==='PLAY'&&y.zone==='PLAY'
  &&_reqBattlecryRepeat().verifyConsumedRepeatSources(primary.repeatConsumed??[],before.goldenRepeatModifiers,after.goldenRepeatModifiers,a.controller)
  &&x.attack===primary.beforeAttack&&x.health===primary.beforeHealth&&y.attack>=primary.attack&&y.health>=primary.health
  &&verifyGoldenThreshold(primary,x,y);
 if(confirmed)action.goldenBattlecryReceipt={status:'source-deployed-and-golden-form-observed',sourceEntityId:a.id,sourceCardId:a.cardId,
  targetEntityId:y.id,normalCardId:x.cardId,goldenCardId:y.cardId,duration:'permanent',
  observedAttackGain:y.attack-x.attack,observedHealthGain:y.health-x.health,
  consumedRepeatSources:(primary.repeatConsumed??[]).map(e=>e.entityId),earnedTripleReward:false,trainingLabel:false};
 return confirmed;
}
function temporaryForms(ctx){
 if(!ctx)return [];
 const held=(ctx.flags?.temporaryGoldenForms||[]).slice(),catalog=_modDataCardCatalog;
 for(const unit of ctx.board||[])if(unit.enchantments?.some(e=>['BG24_Reward_719te','BG25_044e2'].includes(e.cardId)))
  held.push({id:unit.id??unit.entityId,goldenCardId:unit.cardId,normalCardId:catalog.records[unit.cardId]?.identity.normalId,duration:'until-next-turn'});
 const seen=new Set();return held.filter(m=>!seen.has(m.id)&&ctx.board.some(e=>(e.id??e.entityId)===m.id&&e.cardId===m.goldenCardId)
  &&(seen.add(m.id),true));
}
function isProjectedForm(entity){
 const p=entity?.goldenFormProjection,r=_modDataCardCatalog.records;
 return entity?.projectionOnly===true&&p?.kind==='conditional-golden-form'&&p.toCardId===entity.cardId
  &&r[p.normalCardId]?.identity.goldenId===p.goldenCardId
  &&(p.direction==='golden'&&p.fromCardId===p.normalCardId&&p.toCardId===p.goldenCardId
   ||p.direction==='normal'&&p.fromCardId===p.goldenCardId&&p.toCardId===p.normalCardId);
}
function expireTemporaryForms(ctx,{cards}={}){
 const marks=temporaryForms(ctx),unknown=[],parameterGaps=[];
 if(!marks.length)return {status:'modeled',nextState:ctx,expired:[],unknown,parameterGaps};
 const draft=_reqStateSemantics().makeSearchState(ctx),slot=require('../data/current-script-slots'),
  keywordTags=['DIVINE_SHIELD','TAUNT','REBORN','WINDFURY','MEGA_WINDFURY','STEALTH','VENOMOUS','POISONOUS'];
 for(const mark of marks){
  const target=draft.board.find(e=>(e.id??e.entityId)===mark.id),normal=cards.getCard(mark.normalCardId,false),golden=cards.getCard(mark.goldenCardId,false);
  if(!target||!normal||!golden||normal.battlegroundsPremiumDbfId!==golden.dbfId||golden.battlegroundsNormalDbfId!==normal.dbfId
   ||keywordTags.some(k=>!!golden.mechanics?.includes(k)!==!!normal.mechanics?.includes(k))){
   unknown.push('temporary-golden-form-or-intrinsic-keyword-reversion-unbound:'+mark.id);continue;
  }
  const parameters={};
  for(let n=1;n<=6;n++){
   const key='TAG_SCRIPT_DATA_NUM_'+n,value=slot.read(target,n).value,a=normal.tags?.[key],b=golden.tags?.[key],
    deity=_reqDeitySpellSource(),literal=_reqDataCastGrowthSource(),
    fixedSelf=deity.RULES[normal.id]?.kind==='self'&&deity.definitionMatches(normal.id,normal)&&deity.definitionMatches(golden.id,golden),
    sharedCast=literal.rules[normal.id]?.kind==='hooktail'&&literal.definitionMatches(normal.id,normal)&&literal.definitionMatches(golden.id,golden);
   if(a==null&&b==null&&value==null)continue;
   const inherited=Number.isSafeInteger(value)?value:mark.normalParameters?.[key];
   if(Number.isSafeInteger(a)&&a>=0&&(value===b||fixedSelf||sharedCast&&a===b&&Number.isSafeInteger(inherited)))
    parameters[key]=sharedCast&&a===b&&Number.isSafeInteger(inherited)?inherited:a;
   else parameterGaps.push({entityId:mark.id,cardId:normal.id,slot:n,previousGoldenValue:value??null,
    reason:'new-normal-current-parameter-not-derived-from-golden-default'});
  }
  // This is the conditional next recruit, after combat healing, not a change
  // to the observed current board or its damage.
  target.tags={...target.tags,DAMAGE:0};
  const source={id:mark.id,cardId:mark.sourceCardId||HAMMER},r=require('./sdk-end-turn').project(draft,source,{cards,projectedOrder:true,
   primaryGolden:{mode:'expire',targetId:mark.id,targetCardId:golden.id,goldenCardId:golden.id,normalCardId:normal.id}});
  if(r.status!=='modeled'){unknown.push(r.reason||'temporary-golden-expiry-unmodeled');continue;}
  const next=draft.board.find(e=>(e.id??e.entityId)===mark.id);
  next.enchantments=(next.enchantments||[]).filter(e=>!['BG24_Reward_719te','BG25_044e2'].includes(e.cardId));
  next.tags={...next.tags,...parameters};next.temporaryGoldenExpired=true;
 }
 if(unknown.length)return {status:'observation-boundary',unknown,parameterGaps,expired:[],scope:'conditional-next-recruit-form; not observed'};
 draft.flags={...draft.flags,temporaryGoldenForms:[],temporaryGoldenParameterGaps:parameterGaps};
 return {status:'modeled',nextState:draft,expired:marks.map(m=>m.id),unknown,parameterGaps,
  scope:'conditional-next-recruit-normal-form-with-retained-gains; pinned SDK aura difference; not observed'};
}
function pendingEntry(ctx,candidate,cards){
 const a=candidate.action,modeled=a.goldenExpected?.primary?.schema==='current-golden-primary/v1'||!!a.heroStatsExpected?.goldenForm;
 if(!modeled||!['TB_BaconShop_HP_046',HAMMER,'BG25_044t',ALCHEMY,...GOLDEN_BATTLECRIES.keys()].includes(a.cardId))return null;
 const brain={cards,card:id=>cards.getCard(id,false)},afterCost={...ctx,gold:ctx.gold-candidate.cost,
   hand:ctx.hand.filter(e=>e.id!==a.entityId)},row=chooseGoldenHammerTarget({targets:[a.target],ctx:afterCost,brain,sourceCardId:a.cardId}).audit?.candidates?.[0];
 if(!row?.engine||row.conditionalEngineStatGain<=0)return null;
 const ids=availableKnownCastRows(afterCost,brain).map(e=>({id:e.id,cardId:e.cardId}));
 return {...require('./spell-runtime-context').stamp(ctx),sourceEntityId:a.entityId,sourceCardId:a.cardId,kind:'golden-current-cast-option',
  targetEntityId:row.entityId,normalCardId:row.cardId,goldenCardId:row.goldenCardId,engine:row.engine,spells:ids,castBudgetMs:ctx.recruitRemainingMs,
  value:row.conditionalEngineStatGain*.12,pendingCount:0,currentGoldGain:0,
  basis:'existing conditional current-turn engine increment for already owned casts; primary stats have a separate terminal owner',
  conditions:['observe-actual-golden-form-and-current-parameters','use-only-current-owned-spells-within-this-turn','no-future-draws-or-extra-golden-turns']};
}
function pendingBound(ctx,e,cards){
 const target=ctx.board.find(t=>t.id===e.targetEntityId&&t.cardId===e.goldenCardId&&t.tags?.CONTROLLER===ctx.playerId),
  normal=cards.getCard(e.normalCardId,false),golden=cards.getCard(e.goldenCardId,false),deity=_reqDeitySpellSource(),literal=_reqDataCastGrowthSource();

 if(!target||normal?.battlegroundsPremiumDbfId!==golden?.dbfId||golden?.battlegroundsNormalDbfId!==normal?.dbfId
  ||!e.spells?.length||new Set(e.spells.map(s=>s.id)).size!==e.spells.length||e.pendingCount!==0
  ||!e.spells.every(s=>ctx.hand.some(h=>h.id===s.id&&h.cardId===s.cardId&&spellTriggerSource(h,id=>cards.getCard(id,false))==='tavern')))return false;
 if(!Number.isFinite(e.castBudgetMs)||e.castBudgetMs<0)return false;
 const available=availableKnownCastRows({...ctx,recruitRemainingMs:e.castBudgetMs},{cards,card:id=>cards.getCard(id,false)}).map(e=>({id:e.id,cardId:e.cardId}));
 if(!_modUtil.isDeepStrictEqual(available,e.spells))return false;
 let engine;
 if(e.engine?.kind==='mindflayer-self-growth'&&deity.definitionMatches(normal.id,normal)&&deity.definitionMatches(golden.id,golden)){
  const a=deity.RULES[normal.id].pair,b=deity.RULES[golden.id].pair;engine={kind:e.engine.kind,attack:b[0]-a[0],health:b[1]-a[1]};
 }else if(e.engine?.kind==='hooktail-board-attack'&&literal.definitionMatches(normal.id,normal)&&literal.definitionMatches(golden.id,golden)){
  engine={kind:e.engine.kind,attack:(golden.tags.TAG_SCRIPT_DATA_NUM_1*literal.rules[golden.id].triggers
   -normal.tags.TAG_SCRIPT_DATA_NUM_1*literal.rules[normal.id].triggers)*ctx.board.length,health:0};
 }
 return !!engine&&_modUtil.isDeepStrictEqual(engine,e.engine)
  &&e.value===e.spells.length*Math.max(0,engine.attack+engine.health)*.12;
}
module.exports = { HAMMER, ALCHEMY,MOTHER_EYE,TIMEWARP_GILDING,isTargetedGoldenSpell,GOLDEN_BATTLECRIES,goldenPair, chooseGoldenHammerTarget,projectGoldenForm,forecastGoldenSpell,forecastGoldenBattlecry,battlecryCandidates,spellCandidates,deploymentTargetCandidates,validateAction,verifyGoldenBattlecry,captureEye,verifyEye,goldenThresholdExpected,verifyGoldenThreshold,temporaryForms,isProjectedForm,expireTemporaryForms,pendingEntry,pendingBound };
