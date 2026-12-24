'use strict';
const _reqFelboarSpellCounter = () => require('./felboar-spell-counter');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _modUtil = require('node:util');
const _reqSpellForecastState = () => require('./spell-forecast-state');
const _reqGuideSpellGrowth = () => require('./guide-spell-growth');
const _reqEffectTransition = () => require('./effect-transition');
const _reqCombatSpellState = () => require('./combat-spell-state');
const _reqActivationSpellPayout = () => require('./activation-spell-payout');
const _reqButchering = () => require('./butchering');
const _reqSpellTriggerSource = () => require('./spell-trigger-source');
const _reqBountyRepeat = () => require('./bounty-repeat');
const _reqTripleReward = () => require('./triple-reward');
const _reqDataCurrentVisibleState = () => require('../data/current-visible-state');
const _reqCombatOutcomeIncome = () => require('./combat-outcome-income');
// 手中"已建模效果"法术的候选构造。
//
// 背景（两次对局的第 19 回合）：这四张牌在手里、
// 有合法 play 选项，但既不在 EFFECT_PROFILES 里、也不满足"纯 +A/+B"派生条件，
// 于是 buildRecruitCandidates 走不到 chooseTarget，直接 0 候选 → 每回合空过。
//
// 这里只做**绑定 + 构造候选**：当前合法目标进入共享规划比较，效果预测仍用共享的
// forecastSpellWithBoardTriggers，状态推进仍用共享的 applySpellForecast / applyCandidateTransition，
// 估值仍用共享的 spell-purchase。不新建第二套 pipeline，也不给任何一张牌加"固定加分"。
const { effectProfile, HAND_KNOWN_SPELL_BINDINGS, handKnownSpellBinding } = require('../data/effects');
const integer = n => Number.isSafeInteger(n) && n >= 0;

const SPECS = HAND_KNOWN_SPELL_BINDINGS;
const idOf = e => e?.id ?? e?.entityId;
// 脚本槽一律走 current-script-slots.read：它自己做时效/隐藏校验
// （current-visible-state.currentTag），只对**白名单**卡牌的缺失槽返回审计过的 0。
// 这四张不在白名单里，所以缺槽就是 unknown，绝不会拿卡面印刷值顶替实时值。
function slot(entity, n) {
  const v = require('../data/current-script-slots').read(entity, n).value;
  return integer(v) ? v : null;
}
// 实时 CARDTEXT 可以是模板本身，也可以是**按当前槽位渲染**的结果。
// 只接受有来源的替换（{0}←slot1、@←slot1），不做去 HTML/空白归一化（R43）。
const PLACEHOLDERS = Object.freeze({
  BG28_603:Object.freeze([{token:'{0}',slot:1},{token:'{1}',slot:2},{token:'{2}',slot:3}]),
  BG34_689: Object.freeze([{token:'{0}',slot:1},{token:'{1}',slot:2}]),
  BG34_444: Object.freeze([{token:'{0}',slot:1},{token:'{1}',slot:2}]),
  BGS_Treasures_015: Object.freeze([{ token: '{0}', slot: 1 }]),
  TB_BaconShop_Triples_01: Object.freeze([{ token: '@', slot: 1 }]),
});
function liveTextAccepted(value, spec, cardId, entity) {
  if(spec.kind==='butchering')return _reqButchering().textMatches(value,[slot(entity,1),slot(entity,2)]);
  if (value == null) return true;
  if (value === spec.text) return true;
  const tokens = PLACEHOLDERS[cardId];
  if (!tokens) return false;
  let rendered = spec.text;
  for (const { token, slot: n } of tokens) {
    const v = slot(entity, n);
    if (v == null) return false;
    rendered = rendered.split(token).join(String(v));
  }
  return value === rendered;
}
function definitionBound(entity, brain) {
  const cardId = entity?.cardId;
  if (!SPECS[cardId]) return null;
  const card = brain?.card?.(cardId);
  const spec = handKnownSpellBinding(cardId,card);
  if (!card || card.id !== entity.cardId || card.dbfId !== spec.dbfId
    || card.type !== spec.type || card.set !== spec.set || card.text !== spec.text
    || spec.cost!=null&&card.cost!==spec.cost) return null;
  const tags = entity.tags || {};
  if (tags.ZONE !== 'HAND' || tags.CARDTYPE === 'MINION') return null;
  if (!['SPELL', 'BATTLEGROUND_SPELL'].includes(tags.CARDTYPE)) return null;
  if (!Number.isSafeInteger(tags.CONTROLLER) || tags.CONTROLLER <= 0) return null;
  if (!liveTextAccepted(tags.CARDTEXT, spec, entity.cardId, entity)) return null;
  if (!liveTextAccepted(entity.cardText, spec, entity.cardId, entity)) return null;
  if(entity.cardId==='BG33_815'&&(card.tags?.BACON_BOUNTY!==1||tags.BACON_BOUNTY!==1
    ||[1,2,3,4,5,6].some(n=>(card.scriptNums?.[n-1]??null)!==null||tags['TAG_SCRIPT_DATA_NUM_'+n]!=null)))return null;
  return spec;
}
function note(brain, entity, reason) {
  const audit = brain?.lastDecisionAudit;
  if (!audit) return;
  if (!Array.isArray(audit.handKnownSpells)) audit.handKnownSpells = [];
  if (audit.handKnownSpells.some(r => r.entityId === idOf(entity) && r.reason === reason)) return;
  audit.handKnownSpells.push({ entityId: idOf(entity), cardId: entity?.cardId ?? null, reason });
}
function growthOptions(brain) {
  return { terrorGrowth: brain?.experiment?.terrorGrowth !== false,
    azeriteShopGrowth: brain?.experiment?.azeriteShopGrowth !== false,
    deityGrowth: brain?.experiment?.deityGrowth !== false };
}
function forecast(node, effect, targetId, entity, brain) {
  return _reqEffectTransition().forecastSpellWithBoardTriggers(
    node, effect, targetId, id => brain.card(id), entity, {...growthOptions(brain),cards:brain.cards});
}
function freeRefreshCandidates({action,entity,ctx,brain,spec,durationMs}){
 if(action.target!=null||(action.targets||[]).length)return [];
 const cache=new WeakMap(),current=node=>{
  if(cache.has(node))return cache.get(node);
  const source=node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId);
  if(!source||!definitionBound(source,brain))return null;
  const result=forecast(node,{kind:'gain-free-refresh',amount:spec.amount},null,source,brain),casts=result.castCount??1;
  const deferred=_reqFelboarSpellCounter().deferredPrefix(result);
  if(result.status!=='deterministic'&&!deferred||!integer(casts)||!casts)return null;
  const expected={schema:'free-refresh-cast/v1',context:_reqSpellRuntimeContext().stamp(node),sourceEntityId:idOf(source),sourceCardId:source.cardId,
   amount:spec.amount,castCount:casts,expectedGain:spec.amount*casts,
   before:node.freeRefreshCount??null,after:result.nextState.freeRefreshCount??null};
  const bound={result,deferred,action:{...action,cardId:entity.cardId,target:null,spellSource:'tavern',freeRefreshExpected:expected,
   guideSpellExpected:_reqGuideSpellGrowth().spellExpectation(result,node,source,null),reason:`预计增加${expected.expectedGain}次免费刷新，等新报价再决定是否刷新`}};
  cache.set(node,bound);return bound;
 },initial=current(ctx);if(!initial)return [];
 return [{action:initial.action,handEntity:idOf(entity),cost:0,utility:0,durationMs,terminal:true,modelBoundary:'free-refresh-requires-fresh-client-quote',
  actionForState:node=>current(node)?.action,validate:node=>!!current(node),apply:(draft,node)=>{
   const r=current(node);
   return !!r&&_reqSpellForecastState().applySpellForecast(draft,r.result,{sourceEntityId:idOf(entity),allowKnownPrefix:r.deferred});
  }}];
}
function validateFreeRefreshCast(state,action,cardFor){
 if(action.freeRefreshExpected?.schema==='free-refresh-battlecry/v1')
  return require('./refresh-quote').validateBattlecryGrant(state,action,cardFor);
 const e=action.freeRefreshExpected,source=state.entities.get(action.entityId),spec=definitionBound(source,{card:cardFor});
 return spec?.kind==='free-refresh'&&source.tags.CONTROLLER===state.humanPlayer()?.playerId&&action.target==null
  &&e?.schema==='free-refresh-cast/v1'&&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId&&e.amount===spec.amount
  &&integer(e.castCount)&&e.castCount>0&&e.castCount===action.guideSpellExpected?.castCount
  &&_modUtil.isDeepStrictEqual(e.context,_reqSpellRuntimeContext().observedStamp(state))
  &&e.before===require('./health-cost').observedFreeRefreshCount(state)
  &&(e.before===null?e.after===null&&e.expectedGain===e.amount*e.castCount:integer(e.before)&&e.after===e.before+e.amount*e.castCount);
}
function verifyFreeRefreshCast(action,before,after){
 if(action.freeRefreshExpected?.schema==='free-refresh-battlecry/v1')
  return require('./refresh-quote').verifyBattlecryGrant(action,before,after);
 const e=action.freeRefreshExpected;
 if(e?.schema!=='free-refresh-cast/v1'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||action.target!=null
  ||!integer(e.amount)||!e.amount||!integer(e.castCount)||!e.castCount
  ||!_reqSpellRuntimeContext().receiptMatches(e.context,before,after,{required:true})||!consumedFromHand(action,before,after))return 'unobserved';
 const expectedGain=e.amount*e.castCount;
 const observedGain=integer(before.freeRefreshCount)&&integer(after.freeRefreshCount)?after.freeRefreshCount-before.freeRefreshCount:null;
 action.freeRefreshReceipt={sourceConsumed:true,expectedGain,observedGain,
  before:before.freeRefreshCount??null,after:after.freeRefreshCount??null};
 if(e.before===null&&e.after===null&&e.expectedGain===expectedGain)return 'unknown';
 return integer(e.before)&&e.after===e.before+expectedGain&&before.freeRefreshCount===e.before&&observedGain===expectedGain
  &&before.gold===after.gold?'confirmed':'unobserved';
}

// ── 1) BG28_571：手里打出获得 1 枚铸币 ──────────────────────────────────────
// 金币只在 applyCandidateTransition 的 gainGold 上结算一次；apply 不再自己加金币。
const completedResourcePrefix=result=>result.status==='observation-boundary'&&result.knownPrefix===true
 &&result.castCount===result.requestedCastCount&&result.spellGeneratedResources?.length>0
 &&result.reasons.length===1&&result.reasons[0]==='spell-generated-resource-requires-observation';
const completedDreadguardPrefix=result=>result.status==='observation-boundary'&&result.knownPrefix===true
 &&result.castCount===result.requestedCastCount&&result.reasons.length===1
 &&result.reasons[0]==='dreadguard-actual-eater-and-shop-meal-require-observation'
 &&result.events.some(event=>event.kind==='dreadguard-consume');
const completedCoinPrefix=result=>completedResourcePrefix(result)||_reqFelboarSpellCounter().deferredPrefix(result)
 ||completedDreadguardPrefix(result);
function coinCandidates({ action, entity, ctx, brain, spec, durationMs,primaryOnly=false }) {
  if(!primaryOnly&&['BG33_815','BG28_810','BG28_521t'].includes(entity.cardId))return observedCoinCandidates({action,entity,ctx,brain,spec,durationMs});
  const amount = spec.amount;
  const name = brain.card(entity.cardId)?.name || entity.cardId;
  const payment = entity.cardId === 'BG28_571'
    ? '（购买本牌按生命值计价，施放不再扣金币或生命）' : '（施放不再支付购买费用；弃牌上限奖励另算）';
  if (!Number.isInteger(amount) || amount <= 0) { note(brain, entity, 'coin-amount-unknown'); return []; }
  if (!Number.isFinite(ctx.gold) || ctx.gold < 0) { note(brain, entity, 'coin-current-gold-unknown'); return []; }
  const assessment = require('./spell-purchase').assessSpellPurchase(entity, ctx, brain, 0);
  if (!assessment.worth) { note(brain, entity, `no-value:${assessment.reason || ''}`); return []; }
  // 只读探针：确认"除金币外没有别的可建模结果"。有别的结果就停在这条边界上，
  // 但仍只结算一次金币；没有别的结果就允许本回合继续花这枚铸币。
  const probe = forecast({ ...ctx, gold: ctx.gold }, { kind: 'gain-gold', amount }, null, entity, brain);
  if(!primaryOnly&&((probe.castCount??1)>1||completedCoinPrefix(probe)))
   return observedCoinCandidates({action,entity,ctx,brain,spec,durationMs,rootForecast:probe});
  const extra = (probe.events || []).filter(e => !['gold', 'felboar-countdown'].includes(e.kind));
  if (probe.status === 'deterministic' && (probe.castCount ?? 1) === 1 && !extra.length&&!probe.felboarSources?.length) {
    return [{
      // 期望字段必须在 action 上：turn-planner 的 boundAction/plan step 只从
      // candidate.action 起，挂在外层会在这里丢掉，回执就永远拿不到。
      action: { ...action, cardId: entity.cardId, target: null,
        reason: `打出${name}：获得${amount}枚铸币${payment}`,
        coinCastExpected: { amount, entityId: idOf(entity), cardId: entity.cardId } },
      handEntity: idOf(entity), cost: 0, gainGold: amount, utility: 0,
      durationMs, terminal: false,
      validate: node => node.hand.some(e => idOf(e) === idOf(entity) && e.cardId === entity.cardId)
        && Number.isFinite(node.gold),
    }];
  }
  if (probe.status === 'deterministic' && (probe.castCount ?? 1) === 1) {
    const cache = new WeakMap();
    const current = node => {
      if (cache.has(node)) return cache.get(node);
      const source = node.hand.find(e => idOf(e) === idOf(entity) && e.cardId === entity.cardId);
      if (!source || !definitionBound(source, brain) || source.tags.CONTROLLER !== node.playerId
        || !Number.isFinite(node.gold)) return null;
      const result = forecast(node, { kind: 'gain-gold', amount }, null, source, brain);
      if (result.status !== 'deterministic' || (result.castCount ?? 1) !== 1) return null;
      const guide = _reqGuideSpellGrowth(), transition = _reqEffectTransition();
      const bound = { result, action: { ...action, cardId: entity.cardId, target: null,
        reason: `打出${name}：获得${amount}枚铸币，并结算当前已建模的施法成长`,
        coinCastExpected: { amount, entityId: idOf(entity), cardId: entity.cardId },
        spellSource: _reqSpellTriggerSource().spellTriggerSource(source, id => brain.card(id)),
        guideSpellExpected: guide.spellExpectation(result, node, source, null) } };
      const shop = transition.shopGrowthExpectation(result), deity = transition.spellGrowthExpectation(result);
      if (shop) bound.action.shopGrowthExpected = shop;
      if (deity) bound.action.spellGrowthExpected = deity;
      cache.set(node, bound);return bound;
    };
    const initial = current(ctx);
    if (!initial?.action.guideSpellExpected) return [];
    return [{ action: initial.action, handEntity: idOf(entity), cost: 0, gainGold: amount,
      utility: 0, durationMs, terminal: false,
      actionForState: node => current(node)?.action ?? null,
      validate: node => !!current(node),
      apply: (draft, node) => {
        const bound = current(node);
        // The transition owns gainGold. Only callback state/events are copied;
        // applySpellForecast deliberately never assigns result.nextState.gold.
        return !!bound && _reqSpellForecastState().applySpellForecast(draft, bound.result,
          { sourceEntityId: idOf(entity) });
      } }];
  }
  const reasons = (probe.reasons || []).join(',') || probe.status;
  return [{
    action: { ...action, cardId: entity.cardId, target: null,
      reason: `打出${name}：获得${amount}枚铸币；场上施法触发结果待观测`,
      coinCastExpected: { amount, entityId: idOf(entity), cardId: entity.cardId } },
    handEntity: idOf(entity), cost: 0, gainGold: amount, utility: 0,
    durationMs, terminal: true,
    modelBoundary: `coin-cast-triggers-require-observation:${reasons}`,
  }];
}

function observedCoinCandidates({action,entity,ctx,brain,spec,durationMs,rootForecast=null}){
 const cache=new WeakMap(),current=node=>{
  if(cache.has(node))return cache.get(node);
  const source=node.hand?.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId);
  if(!source||!definitionBound(source,brain)||source.tags.CONTROLLER!==node.playerId||!integer(node.gold))return null;
  const result=node===ctx&&rootForecast||forecast(node,{kind:'gain-gold',amount:spec.amount},null,source,brain),casts=result.castCount??1,
   amount=result.nextState?.gold-node.gold,context=_reqSpellRuntimeContext().stamp(node);
  if(result.status!=='deterministic'&&!completedCoinPrefix(result)||!integer(casts)||casts<1||amount!==spec.amount*casts||!context)return null;
  const guide=_reqGuideSpellGrowth(),expected=guide.spellExpectation(result,node,source,null),
   bound={result,action:{...action,cardId:entity.cardId,target:null,
    reason:`打出${brain.card(entity.cardId)?.name||entity.cardId}：按当前${casts}次施放回收${amount}金币，到账后重新分配用途`,
    coinCastExpected:{amount,entityId:idOf(entity),cardId:entity.cardId},
    ...(entity.cardId==='BG33_815'?{bountyCoinExpected:{schemaVersion:1,context,castCount:casts,baseAmount:spec.amount,
     sources:result.guideSources?.filter(s=>s.family==='bounty-repeat')||[]}}:{}),
    guideSpellExpected:expected,
    spellSource:_reqSpellTriggerSource().spellTriggerSource(source,id=>brain.card(id))}};
  const transition=_reqEffectTransition(),deity=transition.spellGrowthExpectation(result),shop=transition.shopGrowthExpectation(result);
  if(deity)bound.action.spellGrowthExpected=deity;if(shop)bound.action.shopGrowthExpected=shop;
  cache.set(node,bound);return bound;
 },initial=current(ctx);
 if(!initial){note(brain,entity,entity.cardId==='BG33_815'?'wealth-bounty-current-repeat-or-callbacks-unmodeled':'tavern-coin-current-repeat-or-callbacks-unmodeled');
  return coinCandidates({action,entity,ctx,brain,spec,durationMs,primaryOnly:true}).map(c=>({...c,terminal:true,
   modelBoundary:'coin-primary-only; repeats-and-callbacks-require-observation'}));}
 return [{action:initial.action,handEntity:idOf(entity),cost:0,gainGold:0,utility:0,durationMs,terminal:initial.result.status!=='deterministic',
  actionForState:node=>current(node)?.action??null,validate:node=>!!current(node),terminalForState:node=>current(node)?.result.status!=='deterministic',
  apply:(draft,node)=>{const bound=current(node);if(!bound)return false;
   if(!_reqSpellForecastState().applySpellForecast(draft,bound.result,{sourceEntityId:idOf(entity),
    allowKnownPrefix:bound.result.status!=='deterministic'}))return false;
   // This candidate owns gold here, rather than a root-fixed gainGold. Selling
   // the multiplier earlier in the line must immediately reprice this cast.
   draft.gold=bound.result.nextState.gold;return true;}}];
}

function captureBountyCoin(state,action){
 const owner=state.humanPlayer?.()?.playerId,spell=state.entities?.get(action.entityId),activity=require('../data/current-activity');
 return {castContext:_reqSpellRuntimeContext().observedStamp(state),
  spell:spell?{id:spell.id,cardId:spell.cardId,controller:spell.tags.CONTROLLER,zone:spell.tags.ZONE,bountyMark:spell.tags.BACON_BOUNTY}:null,
  sources:[...(state.entities?.values()||[])].filter(e=>e.tags.CONTROLLER===owner&&e.tags.ZONE==='PLAY'&&_reqBountyRepeat().IDS.has(e.cardId))
   .map(e=>({id:e.id,cardId:e.cardId,controller:e.tags.CONTROLLER,zone:e.tags.ZONE,cardType:e.tags.CARDTYPE,
    silenced:activity.read(e,'SILENCED').value,dormant:activity.read(e,'DORMANT').value,bountyAura:e.tags.AURA,cardText:e.tags.CARDTEXT??null,
    scriptData:Object.fromEntries([1,2,3,4,5,6].map(n=>['TAG_SCRIPT_DATA_NUM_'+n,e.tags['TAG_SCRIPT_DATA_NUM_'+n]??null]))}))};
}

// ── 2) BGS_Treasures_015：+{slot1} 攻击力与圣盾 ─────────────────────────────
function statsShieldCandidates({ action, entity, ctx, brain, spec, durationMs }) {
  if (spec.attackSlot!=null&&slot(entity, spec.attackSlot) == null) { note(brain, entity, 'attack-slot-unobserved'); return []; }
  const profile = effectProfile(entity.cardId, brain.cards);
  if (!profile || profile.executionReady === false) { note(brain, entity, 'effect-profile-unavailable'); return []; }
  const assessment = require('./spell-purchase').assessSpellPurchase(entity, ctx, brain, 0);
  if (!assessment.worth) { note(brain, entity, `no-value:${assessment.reason || ''}`); return []; }
  const targets=node=>[...(node.board||[]),...(profile.effect.allowTavernTarget?node.shop||[]:[])],
    allowed=(node,e)=>[node.playerId,...(profile.effect.allowTavernTarget?[node.botPlayerId]:[])].includes(e?.tags?.CONTROLLER)&&e?.tags.ZONE==='PLAY'
    &&e.tags.CARDTYPE==='MINION'&&!e.tags.DORMANT&&!e.dormant;
  return [...new Set(action.targets||[])].flatMap(targetId=>{
    if(!targets(ctx).some(e=>idOf(e)===targetId&&allowed(ctx,e)))return [];
    const cache=new WeakMap();
    const current=node=>{
      if(cache.has(node))return cache.get(node);
      const source=(node.hand||[]).find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId),
        target=targets(node).find(e=>idOf(e)===targetId),
        observed=source&&require('../data/effects').withObservedBuffAmounts(profile,source);
      if(!source||!definitionBound(source,brain)||source.tags.CONTROLLER!==node.playerId
        ||!allowed(node,target)||observed?.executionReady===false||!integer(observed?.effect?.attack))return null;
      const result=forecast(node,observed.effect,targetId,source,brain);
      if(!result.nextState)return {result:null,action:{...action,cardId:entity.cardId,target:targetId,
        statsAndKeywordExpected:{targetEntityId:targetId,attack:observed.effect.attack,health:0,keyword:'DIVINE_SHIELD',sourceCardId:entity.cardId},
        reason:'使用当前已确认的攻击与圣盾主效果，附加触发到账后重新规划'}};
      const guide=_reqGuideSpellGrowth(),transition=_reqEffectTransition(),
        expected=guide.spellExpectation(result,node,source,targetId),attack=observed.effect.attack;
      if(!expected?.recipients.length)return null;
      const bound={result,action:{...action,cardId:entity.cardId,target:targetId,
        reason:attack?`使目标获得+${attack}攻击力和圣盾，结算当前已建模的施法回调`:'使目标获得圣盾，结算当前已建模的施法回调',
        statsAndKeywordExpected:{targetEntityId:targetId,attack,health:0,keyword:'DIVINE_SHIELD',sourceCardId:entity.cardId},
        spellSource:_reqSpellTriggerSource().spellTriggerSource(source,id=>brain.card(id)),guideSpellExpected:expected}};
      const shop=transition.shopGrowthExpectation(result),deity=transition.spellGrowthExpectation(result);
      if(shop)bound.action.shopGrowthExpected=shop;
      if(deity)bound.action.spellGrowthExpected=deity;
      cache.set(node,bound);return bound;
    };
    const initial=current(ctx);
    if(!initial){note(brain,entity,'stats-and-shield-current-chain-unobserved');return [];}
    // All primary/callback stats and the keyword enter boardDelta once.
    return [{action:initial.action,handEntity:idOf(entity),cost:0,utility:0,durationMs,
      terminal:initial.result?.status!=='deterministic',
      terminalForState:node=>current(node)?.result?.status!=='deterministic',
      ...(!initial.result?{utility:assessment.value}:{}),
      ...(initial.result?.status!=='deterministic'?{modelBoundary:initial.result?.reasons?.[0]||'stats-and-shield-forecast-requires-observation'}:{}),
      actionForState:node=>current(node)?.action??null,validate:node=>!!current(node),
      apply:(draft,node)=>{
        const bound=current(node);if(!bound)return false;
        if(!bound.result)return true;
        const applied=_reqSpellForecastState().applySpellForecast(draft,bound.result,
          {sourceEntityId:idOf(entity),allowKnownPrefix:true});
        if(applied&&bound.result.status!=='deterministic')draft.flags={...draft.flags,guideSpellObservationRequired:{reasons:bound.result.reasons}};
        return applied;
      }}];
  });
}

// ── 3) TB_BaconShop_Triples_01：发现一个"本牌实时等级"的随从 ────────────────
// 发现内容的身份在 CHOICES 到来之前不可知：候选只登记等级与来源，不预填任何牌，
// 也不断言 offer 数量（由真实 CHOICES 决定）。
function discoverTierCandidates({ action, entity, ctx, brain, spec, durationMs }) {
  const tier = slot(entity, spec.tierSlot);
  // 等级必须来自本牌实时槽位：既不能用当前酒馆等级，也不能用 tier+1 顶替。
  if (tier == null || tier < 1 || tier > 7) {
    note(brain, entity, `discover-tier-slot-${tier == null ? 'unobserved' : 'out-of-range'}`);
    return [];
  }
  // 估值复用 buildRecruitCandidates 里同一条 discover-current-tier-minion 公式
  // （tierDiscover 分支：0.4 + 0.18*tier - 0.12*cost，手里打出 cost 为 0），
  // 不新增权重。
  const utility = Math.max(0, 0.4 + 0.18 * tier);   // 既有 tier-discover 机会估价（heuristic，非实测）
  const bindings = new WeakMap();
  const current = node => {
    if (bindings.has(node)) return bindings.get(node);
    const source=node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId);
    if(!source||slot(source,spec.tierSlot)!==tier||!definitionBound(source,brain))return null;
    const input={...action,cardId:source.cardId,target:null,
      reason:`使用三连奖励：发现一个等级${tier}的随从；实际选项待观测`,
      discoverExpected:{tier,sourceCardId:source.cardId,sourceEntityId:idOf(source),offerCount:'observed-by-fresh-choices'}};
    const result=forecast(node,{kind:'cast-callbacks-only'},null,source,brain);
    let bound;
    if(result.status==='deterministic'){
      const expected=_reqGuideSpellGrowth().spellExpectation(result,node,source,null);
      if(!expected)return null;
      const counter=castCounterExpectation(result,node,source);
      bound={result,action:{...input,guideSpellExpected:expected,
        ...(counter?{spellCastCounterExpected:counter}:{})}};
    }else{
      const terminal=require('./spell-action-preflight').terminalBinding(input,node,id=>brain.card(id),{cards:brain.cards});
      if(!terminal)return null;
      bound={reasons:result.reasons,action:{...input,terminalCastExpected:terminal}};
    }
    bindings.set(node,bound);
    return bound;
  };
  const initial=current(ctx);if(!initial){note(brain,entity,'discover-current-cast-callbacks-unobserved');return [];}
  return [{
    action:initial.action,actionForState:node=>current(node)?.action,
    handEntity: idOf(entity), cost: 0, utility, durationMs, terminal: true,
    // This reward's tier is already fixed on its observed hand entity. Resolve
    // its information before spending on a shop body; upgrading a GOLDEN body
    // before it creates a reward remains a separate planning decision.
    observedDiscovery: { tier, tierSource: 'current-hand-script-slot', changesWithTavernTier: false },
    modelBoundary: 'triple-discover-offer-requires-observation',
    utilityBasis: 'existing-tier-discover-option-prior; heuristic-not-measured-gain',
    validate: node => !!current(node),
    apply:(draft,node)=>{
      const bound=current(node);
      if(!bound)return false;
      if(bound.result)return _reqSpellForecastState().applySpellForecast(
        draft,bound.result,{sourceEntityId:idOf(entity)});
      draft.flags={...draft.flags,guideSpellObservationRequired:{reasons:bound.reasons}};
      return true;
    },
  }];
}

// ── 4) BGS_Treasures_039：偷取当前酒馆，然后刷新 ────────────────────────────
function transferShopCards(draft,ids,cardFor){
  if(!Array.isArray(ids)||new Set(ids).size!==ids.length||draft.hand.length+ids.length>(draft.handMax??10))return false;
  const taken=ids.map(id=>draft.shop.find(e=>idOf(e)===id));if(taken.some(e=>!e))return false;
  const size=draft.hand.length,before={...draft};
  draft.shop=draft.shop.filter(e=>!ids.includes(idOf(e)));
  draft.hand=[...draft.hand,...taken.map((card,i)=>({...card,tags:{...card.tags,ZONE:'HAND',ZONE_POSITION:size+i+1,
    CONTROLLER:Number.isSafeInteger(draft.playerId)?draft.playerId:card.tags?.CONTROLLER}}))];
  for(const source of taken){
    const acquired=draft.hand.find(e=>idOf(e)===idOf(source)),
      layer=require('./life-payment').applyAcquisitionHealthThreshold(source,acquired,before,draft,cardFor);
    if(layer.status==='observation-boundary')return false;
  }
  return true;
}
function shopStealMayMerge(stateCtx, castEntityId, cards) {
  const shop = Array.isArray(stateCtx.shop) ? stateCtx.shop : [];
  if (!shop.length || !cards) return false;
  const { copyAcquisition } = require('./copy-eligibility');
  const { mixedElementalAcquisition } = _reqTripleReward();
  const baseHand = (Array.isArray(stateCtx.hand) ? stateCtx.hand : []).filter(e => idOf(e) !== castEntityId);
  for (const s of shop) {
    if (s?.tags?.CARDTYPE !== 'MINION') continue;
    const others = shop.filter(x => idOf(x) !== idOf(s) && x?.tags?.CARDTYPE === 'MINION')
      .map(x => ({ ...x, tags: { ...x.tags, ZONE: 'HAND', CONTROLLER: stateCtx.playerId } }));
    const poolCtx = { ...stateCtx, hand: [...baseHand, ...others] };
    if (copyAcquisition(s, poolCtx, cards).completes || mixedElementalAcquisition(s, poolCtx, cards)) return true;
  }
  return false;
}
function stealShopCandidates({ action, entity, ctx, brain, spec, durationMs }) {
  const shop = Array.isArray(ctx.shop) ? ctx.shop : [];
  if (!shop.length) { note(brain, entity, 'shop-empty'); return []; }
  if (shop.some(e => !Number.isSafeInteger(idOf(e)))) { note(brain, entity, 'shop-identity-unobserved'); return []; }
  const handMax = Number.isInteger(ctx.handMax) && ctx.handMax > 0 ? ctx.handMax : 10;
  const handAfterCast = (Array.isArray(ctx.hand) ? ctx.hand.length : 0) - 1;
  if (handAfterCast + shop.length > handMax) {
    // 超出容量时游戏按某种顺序烧牌/溢出，当前没有该顺序的来源定义 → 不出手。
    note(brain, entity,
      `steal-shop-overflow-order-unobserved:hand=${handAfterCast},shop=${shop.length},max=${handMax}`);
    return [];
  }
  if (shopStealMayMerge(ctx, idOf(entity), brain.cards)) {
    note(brain, entity, 'steal-shop-triple-merge-order-unobserved');
    return [];
  }
  const ids = shop.map(idOf);
  // 捕获当时的具体实体身份：entityId + cardId（同名卡也不许用数字 id 巧合当真）。
  // owner 是"谁的酒馆"，after 必须证明这些牌进了本方手牌。
  const rows = shop.map(e => ({ entityId: idOf(e), cardId: e.cardId }));
  // 估值复用 buildRecruitCandidates 里同一条 steal-whole-tavern 公式（0.35*张数，上限 2）。
  return [{
    action: { ...action, cardId: entity.cardId, target: null,
      reason: `使用夺心护目镜：先把当前酒馆${shop.length}张牌收入手牌，刷新后的酒馆待观测`,
      stealShopExpected: { owner: ctx.playerId, shopOwner: ctx.botPlayerId ?? null,
        rows, sourceCardId: entity.cardId } },
    // 当前酒馆的牌已经真实进入手牌（potential/handSlots 轴），不再按张数重复计价。
    handEntity: idOf(entity), cost: 0, utility: 0,
    durationMs, terminal: true,
    modelBoundary: 'refreshed-tavern-requires-observation',
    // 已知前缀：酒馆里的这几张牌进入手牌。刷新出的新牌没有任何身份来源，
    // 因此不预填、也不把"商店清空"当成最终完成。
    validate: node => node.shop.length === ids.length
      && ids.every(id => node.shop.some(e => idOf(e) === id))
      && !shopStealMayMerge({ ...ctx, ...node }, idOf(entity), brain.cards),
    apply: draft => {
      if(!transferShopCards(draft,ids,cid=>brain.card(cid)))return false;
      draft.shop = [];
      draft.flags = { ...draft.flags, refreshedTavernUnknown: { afterSteal: true, taken: ids } };
      return true;
    },
  }];
}

// Random theft stops before selection. Existing input, hand-use and physical
// acquisition contracts own the three separate stages; no shop row is chosen
// or moved by the search transition.
const randomStealSource=cardId=>SPECS[cardId]?.kind==='random-shop-steal';
function randomStealBinding(ctx,sourceId,cardFor){
 const source=ctx.hand.find(e=>idOf(e)===sourceId),spec=source&&definitionBound(source,{card:cardFor}),
  context=_reqSpellRuntimeContext().stamp(ctx),visible=_reqDataCurrentVisibleState();
 if(spec?.kind!=='random-shop-steal'||!context||source.tags.CONTROLLER!==ctx.playerId)return null;
 const pirateContract=source.cardId==='BG31_891';
 if(pirateContract&&((ctx.game?.clientBuild??ctx.clientBuild)!==260747||ctx.mode!=='solo'
  ||!visible.visible(source,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['HAND']})
  ||source.tags.COST!==0||!visible.currentTag(source,'COST')))return null;
 const stock=ctx.shop.filter(e=>e.tags.CONTROLLER===ctx.botPlayerId&&visible.visible(e,{types:['MINION'],zones:['PLAY']}));
 const types=pirateContract?stock.map(e=>require('../data/current-effective-races').read(e,ctx,cardFor)):null;
 if(types?.some(view=>!view))return null;
 const offers=stock.filter((_,i)=>!types||types[i].races.some(race=>race==='PIRATE'||race==='ALL'))
  .map(e=>({entityId:idOf(e),cardId:e.cardId}));
 if(!offers.length)return null;
 // Inspect repeat sources without running a no-op primary: callbacks may hit
 // the stolen row after it changes zone and therefore cannot be projected here.
 const first=require('./first-spell-repeat'),repeat=first.inspect(ctx,source,cardFor),
  bounty=_reqBountyRepeat().inspect(ctx,source,cardFor),
  active=e=>!e.tags?.SILENCED&&!e.tags?.DORMANT&&!e.silenced&&!e.dormant,
  unmodeled=[...(ctx.board||[]),...(ctx.trinkets||[]),...(ctx.questRewardEntities||[]),...(ctx.heroPowers||[])]
   .some(e=>active(e)&&!first.handles(e,ctx,repeat.sources||[])&&!first.inactiveDuringRecruit(e,ctx,cardFor)
    &&/法术.{0,20}(?:额外施放|施放两次|施放三次|再次施放)/.test(String(cardFor(e.cardId)?.text??'').replace(/<[^>]*>|\s/g,''))),
  castCount=!unmodeled&&repeat.status==='known'&&bounty.status==='known'?bounty.casts+repeat.extraCasts:null;
 return {schema:'random-shop-steal-use/v1',context,sourceEntityId:sourceId,sourceCardId:source.cardId,
  owner:ctx.playerId,shopOwner:ctx.botPlayerId,offers,castCount,repeatSources:repeat.status==='known'?repeat.sources:[],
  handCount:ctx.hand.length,handMax:ctx.handMax,heroCardId:ctx.heroCardId??null};
}
function buildRandomStealCandidates({action,entity,ctx,brain,durationMs}){
 if(action.target!=null||(action.targets||[]).length)return [];
 const bind=node=>{const expected=randomStealBinding(node,idOf(entity),cid=>brain.card(cid));if(!expected)return null;
  const a={...action,cardId:entity.cardId,target:null,randomStealExpected:expected,spellSource:'tavern',
   reason:entity.cardId==='BG31_891'?'随机偷取酒馆海盗，观察入手或三连后重新规划':'随机偷取当前酒馆随从；实际入手或三连到账后重新规划'},
   input=require('./spell-action-preflight').terminalBinding(a,node,cid=>brain.card(cid),{cards:brain.cards});
  return input?{...a,terminalCastExpected:input}:null;
 },initial=bind(ctx);if(!initial)return [];
 return [{action:initial,handEntity:idOf(entity),cost:0,utility:0,durationMs,terminal:true,
  modelBoundary:'random-shop-selection-transfer-and-callbacks-require-observation',actionForState:bind,validate:node=>!!bind(node),
  apply:(draft,node)=>{const a=bind(node);if(!a)return false;
   require('./first-spell-repeat').apply(draft,a.randomStealExpected.repeatSources);
   draft.flags={...draft.flags,randomShopStealUsed:{...draft.flags?.randomShopStealUsed,[idOf(entity)]:a.randomStealExpected}};return true;}}];
}
function randomStealCount(e){
 return Math.min(e.castCount??1,e.offers.length,Math.max(0,e.handMax-e.handCount+1));
}
function randomStealOption(ctx,action,cards){
 if(action.kind!=='play'||action.target!=null)return null;
 const e=randomStealBinding(ctx,action.entityId,cid=>cards?.getCard?.(cid,false));
 if(!e||!_modUtil.isDeepStrictEqual(e,action.randomStealExpected))return null;
 const pendingCount=randomStealCount(e);if(!Number.isSafeInteger(pendingCount)||pendingCount<1)return null;
 return {...e.context,kind:'random-shop-steal-option',sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
  expected:e,pendingCount,value:.35*pendingCount,currentGoldGain:0,actualGainConfirmed:false,
  basis:'existing-steal-whole-tavern-prior; capacity-limited-conditional-transfer-only',
  conditions:['observe-source-use','observe-selected-current-shop-minion-in-owned-hand-or-causal-triple','replan-from-fresh-state']};
}
function randomStealPendingBound(ctx,entry){
 const e=entry.expected;
 return e?.schema==='random-shop-steal-use/v1'&&randomStealSource(e.sourceCardId)
  &&entry.sourceEntityId===e.sourceEntityId&&entry.sourceCardId===e.sourceCardId
  &&_modUtil.isDeepStrictEqual(ctx.flags?.randomShopStealUsed?.[e.sourceEntityId],e)
  &&_modUtil.isDeepStrictEqual(_reqSpellRuntimeContext().stamp(ctx),e.context)
  &&ctx.handMax===e.handMax&&!ctx.hand.some(row=>idOf(row)===e.sourceEntityId)
  &&entry.pendingCount===randomStealCount(e)&&entry.value===.35*entry.pendingCount;
}
function validateRandomSteal(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor);
 return action.kind==='play'&&randomStealSource(action.cardId)&&action.target==null&&!(action.targets||[]).length&&!!ctx
  &&_modUtil.isDeepStrictEqual(randomStealBinding(ctx,action.entityId,cardFor),action.randomStealExpected);
}
function captureRandomSteal(state,action,cardFor){
 const ctx=_reqSpellRuntimeContext().fromState(state,cardFor),ids=new Set(action.randomStealExpected.offers.map(e=>e.entityId));
 return {...captureHandUse(state,action,cardFor),...require('./activation-spell-payout').captureArrivalInventory(state),
  expected:ctx&&randomStealBinding(ctx,action.entityId,cardFor),
  stockRows:[...state.entities.values()].filter(e=>ids.has(idOf(e))).map(e=>structuredClone(e)),
  generatedAcquisition:_reqTripleReward().captureGeneratedAcquisition(state,cardFor,{heroCardId:ctx?.heroCardId})};
}
function verifyRandomSteal(action,before,after){
 const e=action.randomStealExpected,p=before?.randomStealProof,q=after?.randomStealProof;
 if(action.kind!=='play'||!randomStealSource(action.cardId)||action.target!=null||e?.schema!=='random-shop-steal-use/v1'
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||!_modUtil.isDeepStrictEqual(p?.expected,e)||!verifyHandUse(action,e,p,q,before,after))return false;
 const oldIds=new Set((before.handCards||[]).map(r=>r.id)),
  stock=e.offers.flatMap(s=>{const old=p.stockRows.find(r=>idOf(r)===s.entityId&&r.cardId===s.cardId);
   return old?.tags.CONTROLLER===e.shopOwner&&old.tags.ZONE==='PLAY'&&old.tags.CARDTYPE==='MINION'?[old]:[];}),
  current=_reqDataCurrentVisibleState(),
  directArrival=z=>{
   const source=z.causes?.at(-1);
   return source?.entityId===e.sourceEntityId&&source.cardId===e.sourceCardId&&source.owner===e.owner
    &&['PLAY','POWER'].includes(source.type)&&source.channel==='PowerTaskList'&&source.line>p.line&&source.line<=z.line;
  },
  received=stock.filter(old=>{
   const row=q.stockRows.find(r=>idOf(r)===idOf(old)&&r.cardId===old.cardId);
   return !oldIds.has(idOf(old))&&row?.tags.CARDTYPE==='MINION'&&['CONTROLLER','ZONE'].every(k=>current.currentTag(row,k)
    &&row.tagSources?.[k]?.channel==='PowerTaskList'&&row.tagSources[k].line>p.line&&row.tagSources[k].line<=q.line)
    &&row.zoneTransitions?.some(z=>z.cardId===old.cardId&&z.from==='PLAY'&&z.to==='HAND'&&z.channel==='PowerTaskList'
     &&z.line>p.line&&z.line<=q.line&&directArrival(z))
    &&verifyShopTransfer({owner:e.owner,shopOwner:e.shopOwner,rows:[{entityId:idOf(old),cardId:old.cardId}]},before,after)==='confirmed';
  }),requested=Math.min(e.castCount??stock.length,stock.length),
  merged=stock.length?_reqTripleReward().verifyGeneratedAcquisition({...e,requested,arrivals:1,
    handBefore:(before.handCards||[]).map(({id,cardId,cardType,controller,zone})=>({id,cardId,cardType,controller,zone})).sort((a,b)=>a.id-b.id)},p,q,before,after,
   {creatorIds:[e.sourceEntityId],stockSources:stock,removedEntityId:e.sourceEntityId,
    matchEffectCause:z=>z.from!=='PLAY'||z.to!=='HAND'||directArrival(z),
    acceptCard:row=>stock.some(s=>idOf(s)===row.id&&s.cardId===row.cardId)}):null,
  incoming=[...new Set([...received.map(idOf),...(merged?.confirmed?merged.incomingIds:[])])],
  complete=e.castCount!=null&&incoming.length===Math.min(e.castCount,e.offers.length);
 action.randomShopStealReceipt={status:incoming.length?'confirmed-source-use-and-observed-transfer':'confirmed-current-source-use',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,sourceUseConfirmed:true,currentPrefixConfirmed:true,castCount:e.castCount,
  transferStatus:complete?'complete':incoming.length?'partial':'unobserved',receivedEntityIds:incoming,receivedCount:incoming.length,
  actualGainConfirmed:incoming.length>0,settlementConfirmed:complete,callbacksStatus:'unobserved',trainingLabel:false,
  ...(merged?.confirmed?{goldenIds:merged.goldenIds,consumedIds:merged.consumedIds}:{}),
  scope:'closed actual source use; transfers require original shop identity, owned arrival or causal triple; callbacks remain separate'};
 return true;
}

function callbackOnlyPreview(node,source,brain,{currentSlotPrimary=false}={}){
  const result=forecast(node,{kind:'cast-callbacks-only'},null,source,brain),
    // These terminal primaries have no current quality rebinder in the shared
    // forecaster. A witnessed before-cast quality change cannot reuse old slots.
    qualityChanged=currentSlotPrimary&&(result.events||[]).some(e=>e.kind==='before-cast-quality'
      &&Object.values(e.qualityDelta||{}).some(n=>n!==0)),
    known=result.status==='deterministic'&&!qualityChanged,castCount=known?(result.castCount??1):null,
    expected=known?_reqGuideSpellGrowth().spellExpectation(result,node,source,null):null;
  return {result:known?result:null,castCount,
    guide:expected&&(expected.sources.length||expected.recipients.length)?expected:null};
}
function heroPowerDiscoveryBinding(node,source,brain){
 const spec=source&&definitionBound(source,brain),context=_reqSpellRuntimeContext().stamp(node);
 if(spec?.kind!=='discover-hero-power'||source.tags.CONTROLLER!==node.playerId||!context)return null;
 const preview=callbackOnlyPreview(node,source,brain);
 return {...preview,expected:{schema:'hero-power-discover-use/v1',context,
  sourceEntityId:idOf(source),sourceCardId:source.cardId,castCount:preview.castCount}};
}
function buildHeroPowerDiscoveryCandidates({action,entity,ctx,brain,durationMs=900,prospective=false}){
 if(action?.kind!=='play'||action.target!=null||(action.targets||[]).length)return [];
 const current=node=>heroPowerDiscoveryBinding(node,node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId),brain),
  bind=node=>{const b=current(node);return b?{...action,cardId:entity.cardId,target:null,spellSource:'tavern',
   heroPowerDiscoverExpected:b.expected,...(b.guide?{guideSpellExpected:b.guide}:{}),
   reason:'使用身份揭晓；从实际英雄技能菜单选择，替换到账后重新规划'}:null;};
 const initial=bind(ctx);if(!initial)return [];
 return [{action:initial,actionForState:bind,handEntity:idOf(entity),cost:0,utility:0,durationMs,
  forecastOnly:prospective,terminal:true,modelBoundary:'hero-power-discovery-menu-selection-and-replacement-require-observation',
  validate:node=>!!current(node),apply:(draft,node)=>{
   const b=current(node);if(!b||b.result&&!_reqSpellForecastState().applySpellForecast(draft,b.result,{sourceEntityId:idOf(entity)}))return false;
   draft.flags={...draft.flags,heroPowerDiscoverUsed:{...draft.flags?.heroPowerDiscoverUsed,[idOf(entity)]:b.expected}};
   return true;
  }}];
}
function validateHeroPowerDiscovery(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),
  spec=definitionBound(source,{card:cardFor}),e=action.heroPowerDiscoverExpected;
 return action.kind==='play'&&action.target==null&&!(action.targets||[]).length&&spec?.kind==='discover-hero-power'
  &&source.tags.CONTROLLER===state.humanPlayer()?.playerId&&e?.schema==='hero-power-discover-use/v1'
  &&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId&&source.cardId===action.cardId
  &&(e.castCount===null||integer(e.castCount)&&e.castCount>0)
  &&_modUtil.isDeepStrictEqual(e.context,_reqSpellRuntimeContext().observedStamp(state));
}
function captureHeroPowerDiscovery(state,action,cardFor){
 const baseline=require('./hero-choice-opener').captureSpellDiscovery(state,action,cardFor);
 return {...captureLockedDiscoveryUse(state,action,cardFor),oldPowers:baseline?.oldPowers??null,spellDiscovery:baseline};
}
function verifyHeroPowerDiscovery(action,before,after){
 const e=action.heroPowerDiscoverExpected,p=before?.heroPowerDiscoveryProof,q=after?.heroPowerDiscoveryProof;
 if(action.kind!=='play'||SPECS[action.cardId]?.kind!=='discover-hero-power'||action.target!=null||(action.targets||[]).length
  ||e?.schema!=='hero-power-discover-use/v1'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.castCount!==null&&(!Number.isSafeInteger(e.castCount)||e.castCount<1))return false;
 const c=q?.pendingChoice,s=q?.pendingChoiceScope,
  opening=!!c&&!!s&&!p?.knownChoiceIds?.includes(c.id)&&c.complete&&!c.conflict
   &&c.gameId===e.context.gameId&&c.turn===e.context.turn&&c.playerId===e.context.playerId
   &&(c.sourcePlayerId==null||c.sourcePlayerId===e.context.playerId)&&c.sourceEntityId===e.sourceEntityId&&c.source===e.sourceCardId
   &&c.countMin===1&&c.countMax===1&&s.choiceId===c.id&&s.sourceEntityId===e.sourceEntityId&&s.sourceCardId===e.sourceCardId
   &&c.entities.length>0&&new Set(c.entities.map(r=>r.id)).size===c.entities.length
   &&c.entities.every(r=>Number.isSafeInteger(r.id)&&r.id>0&&typeof r.cardId==='string'&&r.cardId.length>0
    &&r.cardType==='Hero_power'&&r.set==='Battlegrounds'),
  closed=verifyHandUse(action,e,p,q,before,after);
 if(!closed&&!(opening&&verifyHandUse(action,e,p,q,before,after,()=>true)))return false;
 action.heroPowerDiscoverReceipt={schema:'hero-power-discover-use-result/v1',status:opening?'confirmed-choice-opening':'confirmed-current-source-use',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,currentPrefixConfirmed:true,sourceUseConfirmed:true,
  castCompletionConfirmed:closed,choiceOpeningConfirmed:opening,...(opening?{choiceId:c.id}:{}),castCount:e.castCount,
  selectionConfirmed:false,replacementConfirmed:false,menuSequenceStatus:'unobserved',actualGainConfirmed:false,trainingLabel:false,
  scope:'source use and observed hero-power offer only; authoritative selection, replaced power and repeat menu sequence remain separate'};
 return true;
}
function ordinaryDiscoveryBinding(node,source,brain){
 const spec=source&&definitionBound(source,brain),context=_reqSpellRuntimeContext().stamp(node);
 if(spec?.kind!=='discover-minion'||source.tags.CONTROLLER!==node.playerId||!context)return null;
 const preview=callbackOnlyPreview(node,source,brain);
 return {...preview,expected:{schema:'ordinary-minion-discover-use/v1',context,
  sourceEntityId:idOf(source),sourceCardId:source.cardId,filter:spec.filter??null,race:spec.race??null,fixedTier:spec.fixedTier??null,
  castCount:preview.castCount,discoveriesPerCast:spec.discoveriesPerCast??1,handCount:node.hand.length,handMax:node.handMax}};
}
function ordinaryDiscoveryCandidates({action,entity,ctx,brain,durationMs}){
 if(action.target!=null||(action.targets||[]).length)return [];
 const current=node=>ordinaryDiscoveryBinding(node,node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId),brain),
  bind=node=>{const b=current(node);return b?{...action,cardId:entity.cardId,target:null,discoverExpected:b.expected,
   reason:'使用随从发现法术；从实际菜单选择，奖励到账后重新规划',...(b.guide?{guideSpellExpected:b.guide}:{})}:null;};
 const initial=bind(ctx);if(!initial)return [];
 return [{action:initial,actionForState:bind,handEntity:idOf(entity),cost:0,utility:0,durationMs,terminal:true,
  modelBoundary:'ordinary-discover-offer-selection-and-arrival-require-observation',validate:node=>!!current(node),
  apply:(draft,node)=>{const b=current(node);if(!b||b.result&&!_reqSpellForecastState().applySpellForecast(draft,b.result,{sourceEntityId:idOf(entity)}))return false;
   draft.flags={...draft.flags,ordinaryMinionDiscoverUsed:{...draft.flags?.ordinaryMinionDiscoverUsed,[idOf(entity)]:b.expected}};return true;}}];
}
function ordinaryDiscoveryPrior(expected){
 return require('./hero-resource-plan').discoverPrior(expected.fixedTier==null?'discover-current-tribe-minion':'discover-current-tier-minion',expected.fixedTier);
}
function retainedDiscoveryCount(castCount,handCount,handMax,discoveriesPerCast=1){
 const perCast=Number.isSafeInteger(discoveriesPerCast)&&discoveriesPerCast>0?discoveriesPerCast:1;
 return Math.min((castCount??1)*perCast,Math.max(0,handMax-handCount));
}
function ordinaryDiscoveryOption(ctx,action,cards){
 if(action.kind!=='play'||action.target!=null)return null;
 const source=ctx.hand.find(e=>idOf(e)===action.entityId&&e.cardId===action.cardId),
  b=ordinaryDiscoveryBinding(ctx,source,{cards,card:id=>cards?.getCard?.(id,false)}),e=b?.expected;
 if(!e||!_modUtil.isDeepStrictEqual(e,action.discoverExpected))return null;
 // The consumed spell frees one slot. Repeated menus do not imply every reward
 // fits; unknown repeats carry only the first conditional opportunity.
 const pendingCount=retainedDiscoveryCount(e.castCount,e.handCount-1,e.handMax,e.discoveriesPerCast),prior=ordinaryDiscoveryPrior(e);
 if(!Number.isSafeInteger(pendingCount)||pendingCount<1||prior==null)return null;
 return {...e.context,kind:'ordinary-minion-discover-option',sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
  expected:e,race:e.race,pendingCount,value:prior*pendingCount,currentGoldGain:0,actualGainConfirmed:false,
  basis:'existing-discover-option-prior; capacity-limited-conditional-value-not-future-minion-stats',
  conditions:['observe-source-bound-menu','select-observed-eligible-minion','observe-actual-owned-arrival']};
}
function ordinaryDiscoveryPendingBound(ctx,entry){
 const e=entry.expected,spec=SPECS[entry.sourceCardId],prior=e&&ordinaryDiscoveryPrior(e);
 return spec?.kind==='discover-minion'&&e?.schema==='ordinary-minion-discover-use/v1'
  &&entry.sourceEntityId===e.sourceEntityId&&entry.sourceCardId===e.sourceCardId
  &&e.filter===(spec.filter??null)&&(e.race??null)===(spec.race??null)&&e.fixedTier===(spec.fixedTier??null)
  &&e.discoveriesPerCast===(spec.discoveriesPerCast??1)
  &&_modUtil.isDeepStrictEqual(ctx.flags?.ordinaryMinionDiscoverUsed?.[e.sourceEntityId],e)
  &&_modUtil.isDeepStrictEqual(_reqSpellRuntimeContext().stamp(ctx),e.context)
  &&ctx.handMax===e.handMax&&!ctx.hand.some(row=>idOf(row)===e.sourceEntityId)
  &&entry.pendingCount===retainedDiscoveryCount(e.castCount,e.handCount-1,e.handMax,e.discoveriesPerCast)&&entry.value===prior*entry.pendingCount;
}
function goldCapCandidates({ action, entity, ctx, brain, spec, durationMs }) {
  const current = node => {
    const source=node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId);
    if(!source||source.tags?.CONTROLLER!==node.playerId||!definitionBound(source,brain))return null;
    const result=forecast(node,{kind:'increase-gold-cap',amount:spec.amount},null,source,brain),
      known=result.status==='deterministic',castCount=known?(result.castCount??1):null,
      expected=known?_reqGuideSpellGrowth().spellExpectation(result,node,source,null):null;
    return {result:known?result:null,guide:expected&&(expected.sources.length||expected.recipients.length)?expected:null,
      cap:{sourceEntityId:idOf(source),singleCastAmount:spec.amount,castCount,
        capacityIncrease:castCount==null?null:spec.amount*castCount}};
  };
  const initial=current(ctx);if(!initial)return [];
  const investment=initial.cap.capacityIncrease==null?null:require('./economy-investment').capacityInvestment(ctx,
    {amount:initial.cap.capacityIncrease,cost:0});
  const bind=node=>{const bound=current(node);return bound?{...action,cardId:entity.cardId,target:null,
    reason:'使用钻探原油：提高金币上限和招募基础金币，结算后重算',
    goldCapCastExpected:bound.cap,...(bound.guide?{guideSpellExpected:bound.guide}:{})}:null;};
  return [{action:bind(ctx),actionForState:bind,handEntity:idOf(entity),cost:0,utility:0,
    ...(investment?{investment}:{}),durationMs,terminal:true,
    modelBoundary:'gold-cap-and-cast-callbacks-require-observation',validate:node=>!!current(node),
    apply:(draft,node)=>{const bound=current(node);
     if(!bound)return false;
     if(bound.result)return _reqSpellForecastState().applySpellForecast(draft,bound.result,{sourceEntityId:idOf(entity)});
     draft.goldCap=null;return true;}}];
}

function lockedDiscoveryCandidates({ action, entity, ctx, brain, spec, durationMs }) {
  const current = node => {
    const source = node.hand.find(e => idOf(e) === idOf(entity) && e.cardId === entity.cardId);
    if (!source || source.tags?.CONTROLLER !== node.playerId || !definitionBound(source, brain)
      || !Number.isSafeInteger(node.tier) || node.tier < 1 || node.tier > 7) return null;
    const context=_reqSpellRuntimeContext().stamp(node);
    if(!context)return null;
    const preview=callbackOnlyPreview(node,source,brain);
    return {...preview,expected:{schema:'locked-discovery-use/v1',context,
      sourceEntityId:idOf(source),sourceCardId:source.cardId,tier:node.tier,
      lockedTurns:spec.lockedTurns,castCount:preview.castCount}};
  };
  const bind = node => {
    const bound=current(node);if(!bound)return null;
    return { ...action, cardId: entity.cardId, target: null,
      reason: `使用搜寻时光：按当前${node.tier}级发现，奖励锁一回合；实际选项与到账后重算`,
      lockedDiscoveryExpected:bound.expected,...(bound.guide?{guideSpellExpected:bound.guide}:{}) };
  };
  const initial = bind(ctx);
  if (!initial) { note(brain, entity, 'current-tier-or-source-unobserved'); return []; }
  return [{ action: initial, actionForState: bind, handEntity: idOf(entity), cost: 0,
    utility: 0,
    durationMs: Math.max(5000, durationMs), terminal: true,
    modelBoundary: 'locked-discovery-offer-and-arrival-require-observation',
    validate: node => !!current(node),apply:(draft,node)=>{
      const bound=current(node);return !!bound&&(!bound.result||_reqSpellForecastState().applySpellForecast(
        draft,bound.result,{sourceEntityId:idOf(entity)}));
    } }];
}

function randomShopBuffCandidates({action,entity,ctx,brain,spec,durationMs}){
 const gems=spec.kind==='persistent-shop-gems';
 const current=node=>{
  const source=node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId),
   attack=source&&slot(source,1),health=source&&slot(source,2);
  if(!source||source.tags.CONTROLLER!==node.playerId||!definitionBound(source,brain)
   ||attack==null||health==null||!gems&&attack+health<=0)return null;
  const context=_reqSpellRuntimeContext().stamp(node);
  if(!context)return null;
  const preview=callbackOnlyPreview(node,source,brain,{currentSlotPrimary:true});
  return {...preview,expected:{sourceEntityId:idOf(source),sourceCardId:source.cardId,attack,health,
    castCount:preview.castCount,schema:gems?'persistent-shop-gems-use/v1':'persistent-random-shop-buff-use/v1',context}};
 };
 const bind=node=>{const bound=current(node);return bound?{...action,cardId:entity.cardId,target:null,
   reason:gems?'使用鲜血宝石弹幕：积累永久刷新强化，当前场面不加属性；刷新后按实际商店重算':
    '使用乘借东风：为未来刷新提供随机商店强化；当前效果与施法回调到账后重算',
   [gems?'persistentShopGemExpected':'randomShopBuffExpected']:bound.expected,
   ...(bound.guide?{guideSpellExpected:bound.guide}:{})}:null;};
 const initial=bind(ctx);if(!initial){note(brain,entity,'random-shop-buff-current-slots-unobserved');return [];}
 return [{action:initial,handEntity:idOf(entity),cost:0,utility:0,durationMs,terminal:true,
  modelBoundary:gems?'persistent-shop-gem-installation-and-callbacks-require-observation':'persistent-random-shop-effect-and-callbacks-require-observation',
  actionForState:bind,validate:node=>!!current(node),apply:(draft,node)=>{
   const bound=current(node);if(!bound)return false;
   if(bound.result&&!_reqSpellForecastState().applySpellForecast(draft,bound.result,{sourceEntityId:idOf(entity)}))return false;
   const expected=bound.expected;
   if(gems&&expected.castCount!=null)draft.shopRaceBuffs=require('./shop-race-buff-ledger').plannedRefresh(draft.shopRaceBuffs,node,
    {...expected,attack:expected.attack*expected.castCount,health:expected.health*expected.castCount});
   return true;
  }}];
}

function combatIncomeBinding(node,source,brain){
 const spec=definitionBound(source,brain);
 if(spec?.kind!=='combat-outcome-income'||source.tags.CONTROLLER!==node.playerId)return null;
 const context=_reqSpellRuntimeContext().stamp(node);if(!context)return null;
 const preview=callbackOnlyPreview(node,source,brain,{currentSlotPrimary:true});
 return {...preview,expected:{schema:'combat-outcome-income-use/v1',context,sourceEntityId:idOf(source),sourceCardId:source.cardId,
  winGold:spec.winGold,tieGold:spec.tieGold,castCount:preview.castCount,
  explicitUnknown:preview.castCount===1?null:'combat-income-repeat-installations-unobserved'}};
}
function buildCombatIncomeCandidates({action,entity,ctx,brain,durationMs=900,prospective=false}){
 if(action.target!=null||(action.targets||[]).length)return [];
 const cache=new WeakMap(),current=node=>{
  if(cache.has(node))return cache.get(node);
  const source=node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId),bound=source&&combatIncomeBinding(node,source,brain);
  if(bound)cache.set(node,bound);return bound;
 },bind=node=>{const b=current(node);return b?{...action,cardId:entity.cardId,target:null,spellSource:'tavern',
  combatIncomeExpected:b.expected,...(b.guide?{guideSpellExpected:b.guide}:{}),
  reason:'使用自负：下场获胜得3枚铸币、平局得1枚；条件收益不作当前金币'}:null;},initial=bind(ctx);
 if(!initial)return [];
 const unknown=!!initial.combatIncomeExpected.explicitUnknown;
 return [{action:initial,actionForState:bind,handEntity:idOf(entity),cost:0,utility:0,durationMs,forecastOnly:prospective,
  terminal:unknown,...(unknown?{modelBoundary:'combat-income-repeat-installations-require-observation'}:{}),
  terminalForState:node=>{const b=current(node);return !b||!!b.expected.explicitUnknown;},validate:node=>!!current(node),
  apply:(draft,node)=>{const b=current(node);if(!b)return false;
   if(b.result&&!_reqSpellForecastState().applySpellForecast(draft,b.result,{sourceEntityId:idOf(entity)}))return false;
   _reqCombatOutcomeIncome().project(draft,b.expected);return true;}}];
}
function validateCombatIncomeUse(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),spec=definitionBound(source,{card:cardFor}),e=action.combatIncomeExpected;
 return spec?.kind==='combat-outcome-income'&&source.tags.CONTROLLER===state.humanPlayer()?.playerId&&action.target==null
  &&e?.schema==='combat-outcome-income-use/v1'&&e.sourceEntityId===action.entityId&&e.sourceCardId===action.cardId
  &&e.winGold===spec.winGold&&e.tieGold===spec.tieGold&&(e.castCount===null||integer(e.castCount)&&e.castCount>0)
  &&e.explicitUnknown===(e.castCount===1?null:'combat-income-repeat-installations-unobserved')
  &&_modUtil.isDeepStrictEqual(e.context,_reqSpellRuntimeContext().observedStamp(state));
}
function captureCombatIncomeUse(state,action,cardFor){
 return {...captureHandUse(state,action,cardFor),playerEntityId:state.humanPlayer()?.entityId,
  installations:_reqCombatOutcomeIncome().pendingInstallations(state)};
}
function verifyCombatIncomeUse(action,before,after){
 const e=action.combatIncomeExpected,p=before?.combatIncomeUseProof,q=after?.combatIncomeUseProof;
 if(action.cardId!=='BG28_884'||action.target!=null||e?.schema!=='combat-outcome-income-use/v1'
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.winGold!==3||e.tieGold!==1
  ||e.castCount!==null&&(!integer(e.castCount)||e.castCount<1)||!verifyHandUse(action,e,p,q,before,after))return false;
 const observedMarkers=(q.installations||[])
  .filter(row=>!p.installations?.some(old=>old.entityId===row.entityId&&old.cardId===row.cardId));
 const installed=observedMarkers.filter(row=>_reqCombatOutcomeIncome().installation(row,{
  owner:e.context.playerId,playerEntityId:p.playerEntityId,sourceId:e.sourceEntityId,
  afterLine:p.line,throughLine:q.line,openFrameIds:q.openFrameIds}));
 action.combatIncomeUseReceipt={status:'confirmed-current-source-use',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,castCount:e.castCount,winGold:e.winGold,tieGold:e.tieGold,
  currentPrefixConfirmed:true,sourceUseConfirmed:true,installationStatus:installed.length?'confirmed':'unobserved',
  repeatInstallationStatus:e.castCount===1?'not-required':'unknown',installedEntityIds:installed.map(row=>row.entityId),
  observedMarkerEntityIds:observedMarkers.map(row=>row.entityId),markerRuntimeStatus:installed.length?'observed-installation':'unproven',
  actualGainConfirmed:false,trainingLabel:false,scope:'closed source use and observed installations; combat payout settles separately'};
 return true;
}

function combatSpellBinding(node,source,brain){
 if(definitionBound(source,brain)?.kind!=='combat-spell'||source.tags.CONTROLLER!==node.playerId)return null;
 const context=_reqSpellRuntimeContext().stamp(node);if(!context)return null;
 const preview=callbackOnlyPreview(node,source,brain,{currentSlotPrimary:true}),pending=_reqCombatSpellState().pending(source);
 return {...preview,expected:{schema:'combat-spell-use/v1',context,sourceEntityId:idOf(source),sourceCardId:source.cardId,
  castCount:preview.castCount,...pending}};
}
function buildCombatSpellCandidates({action,entity,ctx,brain,durationMs=900,prospective=false}){
 if(action.target!=null||(action.targets||[]).length)return [];
 const cache=new WeakMap(),current=node=>{
  if(cache.has(node))return cache.get(node);
  const source=node.hand.find(e=>idOf(e)===idOf(entity)&&e.cardId===entity.cardId),bound=source&&combatSpellBinding(node,source,brain);
  if(bound)cache.set(node,bound);return bound;
 },bind=node=>{const bound=current(node);return bound?{...action,cardId:entity.cardId,target:null,spellSource:'tavern',
  combatSpellExpected:bound.expected,...(bound.guide?{guideSpellExpected:bound.guide}:{}),
  reason:'使用战斗法术：按原手牌实体规划下次战斗效果，实际安装与重复施放分别观测'}:null;},initial=bind(ctx);
 if(!initial)return [];
 const unknown=initial.combatSpellExpected.castCount!==1||!!initial.combatSpellExpected.unknown;
 return [{action:initial,actionForState:bind,handEntity:idOf(entity),cost:0,utility:0,durationMs,forecastOnly:prospective,
  terminal:unknown,...(unknown?{modelBoundary:'combat-spell-primary-or-repeat-installations-require-observation'}:{}),
  terminalForState:node=>{const bound=current(node);return !bound||bound.expected.castCount!==1||!!bound.expected.unknown;},
  validate:node=>!!current(node),apply:(draft,node)=>{
   const bound=current(node);if(!bound)return false;
   if(bound.result&&!_reqSpellForecastState().applySpellForecast(draft,bound.result,{sourceEntityId:idOf(entity)}))return false;
   _reqCombatSpellState().project(draft,bound.expected);return true;
  }}];
}
function validateCombatSpellUse(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),e=action.combatSpellExpected;
 if(definitionBound(source,{card:cardFor})?.kind!=='combat-spell'||source.tags.CONTROLLER!==state.humanPlayer()?.playerId
  ||action.target!=null||e?.schema!=='combat-spell-use/v1'||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.castCount!==null&&(!Number.isSafeInteger(e.castCount)||e.castCount<1)
  ||!_modUtil.isDeepStrictEqual(e.context,_reqSpellRuntimeContext().observedStamp(state)))return false;
 const pending=_reqCombatSpellState().pending(source);
 return _modUtil.isDeepStrictEqual(pending.secret,e.secret)&&_modUtil.isDeepStrictEqual(pending.unknown,e.unknown);
}
function captureCombatSpellUse(state,action,cardFor){
 const owner=state.humanPlayer()?.playerId,current=_reqDataCurrentVisibleState(),family=_reqCombatSpellState();
 return {...captureHandUse(state,action,cardFor),installations:[...state.entities.values()].filter(raw=>family.IDS.has(raw.cardId)).map(raw=>state.currentEntity?.(raw)??raw)
  .filter(row=>family.IDS.has(row.cardId)&&row.tags?.CONTROLLER===owner&&current.visible(row,{types:['SPELL','BATTLEGROUND_SPELL'],zones:['SECRET']}))
  .map(row=>({entityId:idOf(row),cardId:row.cardId,controller:row.tags.CONTROLLER,zone:'SECRET',transitions:structuredClone(row.zoneTransitions||[])}))};
}
function verifyCombatSpellUse(action,before,after){
 const e=action.combatSpellExpected,p=before?.combatSpellUseProof,q=after?.combatSpellUseProof;
 if(SPECS[action.cardId]?.kind!=='combat-spell'||e?.schema!=='combat-spell-use/v1'||action.target!=null
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId
  ||e.castCount!==null&&(!Number.isSafeInteger(e.castCount)||e.castCount<1)||!verifyHandUse(action,e,p,q,before,after))return false;
 const installed=(q.installations||[]).filter(row=>row.cardId===e.sourceCardId&&row.controller===e.context.playerId
  &&!p.installations?.some(old=>old.entityId===row.entityId&&old.cardId===row.cardId)
  &&(row.entityId===e.sourceEntityId||row.transitions.some(t=>t.cardId===e.sourceCardId&&t.to==='SECRET'
   &&t.channel==='PowerTaskList'&&t.line>p.line&&t.line<=q.line&&t.causes?.some(f=>['PLAY','POWER'].includes(f.type)
    &&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.context.playerId
    &&f.channel==='PowerTaskList'&&f.line>p.line&&f.line<=t.line&&!q.openFrameIds?.includes(f.frameId)))));
 const complete=installed.length>0&&e.castCount===1;
 action.combatSpellUseReceipt={status:installed.length?'confirmed-combat-installation':'confirmed-current-source-use',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,currentPrefixConfirmed:true,sourceUseConfirmed:true,
  castCount:e.castCount,combatEffectConfirmed:complete,installationStatus:complete?'complete':installed.length?'unknown':'unobserved',
  repeatInstallationStatus:e.castCount===1?'not-required':'unknown',installedEntityIds:installed.map(row=>row.entityId),
  actualGainConfirmed:false,trainingLabel:false,
  scope:'closed source use and separately observed original-ID SECRET; repeats and combat outcome require observation'};
 return true;
}

const BUILDERS = { butchering:args=>_reqButchering().buildCandidates(args), 'jailer-sticker':args=>_reqButchering().buildCandidates(args),
  coin: coinCandidates, 'gold-cap': goldCapCandidates,
  'surging-scales':args=>require('./surging-scales-receipt').buildCandidates(args),
  'recruit-deathrattle-replay':args=>require('./recruit-deathrattle-replay').buildCandidates(args),
  'held-battlecry-replay':args=>require('./tribal-battlecry-replay').buildCandidates(args),
  'set-armor':args=>require('./armor-set').buildCandidates(args),
  'discover-hero-power':buildHeroPowerDiscoveryCandidates,
  'combat-outcome-income':buildCombatIncomeCandidates,
  'combat-spell':buildCombatSpellCandidates,
  'sell-transfer-left-elemental':args=>require('./stacking-avalanche').buildCandidates(args),
  'sell-transfer-random-friendly':args=>require('./stacking-avalanche').buildCandidates(args),
  'consume-current-shop':args=>require('./sanity-consume').buildCandidates(args),
  'random-shop-golden':args=>require('./spell-specialists').randomShopGolden.buildCandidates(args),
  'typed-shop-refresh':args=>require('./targeted-shop-refresh').buildCandidates(args),
  'spell-shop-refresh':args=>require('./targeted-shop-refresh').buildSpellCandidates(args),
  'random-shop-steal':buildRandomStealCandidates,
  'choose-both-discovery':args=>_reqActivationSpellPayout().buildHandCandidates(args),
  'tavern-spell-discovery':args=>_reqActivationSpellPayout().buildHandCandidates(args),
  'free-refresh':freeRefreshCandidates,
  'known-spell-supply':args=>_reqActivationSpellPayout().buildHandCandidates(args),
  'random-hand-supply':args=>_reqActivationSpellPayout().buildHandCandidates(args),
  'persistent-random-shop-buff': randomShopBuffCandidates,
  'persistent-shop-gems': randomShopBuffCandidates,
  'locked-current-tier-discovery': lockedDiscoveryCandidates, 'stats-divine-shield': statsShieldCandidates,
  'discover-tier': discoverTierCandidates, 'discover-minion':ordinaryDiscoveryCandidates, 'steal-shop-then-refresh': stealShopCandidates };

// The primary hand effect and its cast callbacks are separate obligations.
// Discover/refresh outcomes remain terminal; an explicit callback probe binds only the
// shared cast callbacks, never an offer or the identity of a new shop card.
function castCounterExpectation(result,node,source) {
  const sources=result.felboarSources,casts=result.castCount??1;
  if(result.status!=='deterministic'&&!_reqFelboarSpellCounter().deferredPrefix(result)||!sources?.length||!Number.isSafeInteger(casts)
    ||casts<1||sources.some(s=>s.casts!==casts))return null;
  return {schemaVersion:1,sourceEntityId:idOf(source),sourceCardId:source.cardId,casts,
    context:_reqSpellRuntimeContext().stamp(node),sources};
}
function bindCastCounters(candidate, ctx, entity, spec, brain) {
  const counters = _reqFelboarSpellCounter();
  if (!(ctx.board || []).some(e => counters.IDS.has(e.cardId)
    && !e.tags?.SILENCED && !e.tags?.DORMANT && !e.silenced && !e.dormant)) return candidate;
  const expectation = node => {
    const source = node.hand.find(e => idOf(e) === idOf(entity) && e.cardId === entity.cardId);
    if (!source || !definitionBound(source, brain) || source.tags.CONTROLLER !== node.playerId) return null;
    const bound = candidate.actionForState ? candidate.actionForState(node) : candidate.action;
    if (!bound) return null;
    const effect = spec.kind === 'stats-divine-shield'
      ? { ...effectProfile(entity.cardId, brain.cards)?.effect, attack: slot(source, spec.attackSlot),
        health: 0, keyword: 'DIVINE_SHIELD', duration: 'permanent' }
      : spec.kind === 'coin' ? { kind: 'gain-gold', amount: spec.amount } : { kind: 'cast-callbacks-only' };
    return castCounterExpectation(forecast(node,effect,bound.target??null,source,brain),node,source);
  };
  const initial = expectation(ctx);
  if (!initial) { note(brain, entity, 'spell-cast-counter-requires-observation'); return null; }
  return { ...candidate, action: { ...candidate.action, spellCastCounterExpected: initial },
    actionForState: node => {
      const expected = expectation(node);
      const action = candidate.actionForState ? candidate.actionForState(node) : candidate.action;
      return expected && action ? { ...action, spellCastCounterExpected: expected } : null;
    },
    validate: node => (!candidate.validate || candidate.validate(node)) && !!expectation(node),
    apply: (draft, node) => {
      const expected = expectation(node);
      if (!expected || candidate.apply?.(draft, node) === false) return false;
      for (const s of expected.sources) {
        const e = draft.board.find(e => idOf(e) === s.entityId);
        if (!e || e.cardId !== s.cardId || e.tags?.CONTROLLER !== s.owner
          || ![s.beforeRemaining, s.afterRemaining].includes(e.tags.TAG_SCRIPT_DATA_NUM_1)) return false;
      }
      // A stats spell already projected the shared callback; do not count it
      // twice. A coin still gets its gold only from candidate.gainGold.
      draft.board = draft.board.map(e => {
        const s = expected.sources.find(s => s.entityId === idOf(e));
        return s ? counters.projectCountdown(e, s) : e;
      });
      return true;
    },
  };
}

/**
 * 这四张牌的手牌候选。返回空数组表示"本帧不能安全出手/不划算"，
 * 具体原因写进 lastDecisionAudit.handKnownSpells。
 */
function buildHandKnownSpellCandidates({ action, entity, ctx, brain, durationMs, prospective=false, forecastBudget=null }) {
  if (action?.kind !== 'play' || !entity) return [];
  if (!Number.isSafeInteger(ctx?.playerId) || ctx.playerId <= 0) return [];
  const invocationSet=entity.cardId==='BG37_894'&&ctx.mode==='solo'
    &&require('../data/season-card-data').seasonCardData(ctx.game?.clientBuild??ctx.clientBuild);
  const spec = definitionBound(entity, invocationSet?{card:invocationSet.card}:brain);
  if (!spec) return [];
  if (entity.tags?.CONTROLLER !== ctx.playerId) return [];
  const builder = BUILDERS[spec.kind];
  if (!builder) return [];
  const candidates = builder({action,entity,ctx,brain,spec,durationMs,prospective,forecastBudget,
    diagnose:reason=>note(brain,entity,reason)}) || [];
  if(spec.kind==='discover-tier')return candidates;
  // This terminal primary does not project any secondary cast callbacks.
  // Re-observe them with the actual state instead of attaching a partial receipt.
  if (['butchering','jailer-sticker','surging-scales','recruit-deathrattle-replay','held-battlecry-replay','set-armor','discover-hero-power','combat-outcome-income','combat-spell','sell-transfer-left-elemental','sell-transfer-random-friendly','consume-current-shop','random-shop-golden','choose-both-discovery','tavern-spell-discovery','typed-shop-refresh','spell-shop-refresh','random-shop-steal','free-refresh','known-spell-supply','random-hand-supply','gold-cap', 'locked-current-tier-discovery','persistent-random-shop-buff','persistent-shop-gems'].includes(spec.kind)) return candidates;
  return candidates
    .map(candidate => bindCastCounters(candidate, ctx, entity, spec, brain)).filter(Boolean);
}

// ── 独立观测回执 ────────────────────────────────────────────────────────────
// 这些回执只吃 before/after 两份**真实观测快照**（captureActionState），
// 不接受预测出来的 nextState：预测只能进 apply，不能当到账证据。
// 身份口径：同 id 不等于同实体。手牌里的那张必须 cardId+controller 都对得上；
// 目标必须还是同一张卡、同一主人、仍在场上。
function consumedFromHand(action, before, after) {
  const old = before?.entity, current = after?.entity;
  if (!old || old.id !== action.entityId || !action.cardId || old.cardId !== action.cardId
    || old.zone !== 'HAND' || !Number.isSafeInteger(old.controller)) return false;
  if (current == null) return true;
  // 同号但换了卡或换了主人 → 不是"这张牌被打出"，而是一个新对象占了这个号。
  return current.zone !== 'HAND' && current.cardId === old.cardId
    && current.controller === old.controller;
}

function captureHandUse(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),
  ledger=state.parser?.lifeResourceLedger?.();
 return {context:_reqSpellRuntimeContext().observedStamp(state),line:state.parser?.lineNumber,
  streamId:ledger?.streamId,epoch:ledger?.epoch,lost:ledger?.lost,openFrameIds:ledger?.frames.map(f=>f.frameId),
  handBound:!!source&&!!definitionBound(source,{card:cardFor}),transitions:structuredClone(source?.zoneTransitions||[])};
}
function capturePersistentSpellUse(state,action,cardFor){
 const raw=state.entities.get(action.entityId),source=raw&&(state.currentEntity?.(raw)??raw),
  spec=SPECS[action.cardId],c=cardFor?.(action.cardId);
 return {...captureHandUse(state,action,cardFor),
  definitionBound:['persistent-shop-gems','persistent-random-shop-buff'].includes(spec?.kind)&&c?.id===action.cardId&&c.dbfId===spec.dbfId&&c.type===spec.type&&c.set===spec.set&&c.text===spec.text,
  attack:source&&slot(source,1),health:source&&slot(source,2),
  ...(spec?.kind==='persistent-random-shop-buff'?{randomRefresh:require('./random-refresh-shop').captureInstallation(state)}
   :{persistent:require('./shop-race-buff-ledger').observe(state)})};
}
function captureLockedDiscoveryUse(state,action,cardFor){
 const choice=state.pendingChoice,choices=require('../bg-choice'),pendingChoice=choices.captureChoiceOffer(state,cardFor),
  lock=action.lockedDiscoveryExpected&&require('./spell-specialists').lockedDiscoveryReceipt;
 return {...captureHandUse(state,action,cardFor),
  pendingChoice,
  pendingChoiceScope:choices.ownedRecruitChoiceScope(state,choice),
  ...(lock?{lockedOfferTier:lock.offerTier(pendingChoice?.entities.map(row=>row.cardId)||[],cardFor),
   lockedSelections:lock.capture(state,action,cardFor)}:{}),
  knownChoiceIds:[...new Set([...(state.choiceHistory?.keys?.()||[]),...(choice?[choice.id]:[])])]};
}
function verifyHandUse(action,e,p,q,before,after,closedPrimary=null){
 if(!p?.handBound||p.lost||q?.lost||typeof p.streamId!=='string'||p.streamId!==q?.streamId||p.epoch!==q.epoch
  ||!_modUtil.isDeepStrictEqual(p.context,e.context)||!_modUtil.isDeepStrictEqual(q.context,e.context)
  ||!Number.isSafeInteger(p.line)||!Number.isSafeInteger(q.line)||q.line<=p.line||!consumedFromHand(action,before,after))return false;
 return q.transitions.some(t=>t.cardId===e.sourceCardId&&t.from==='HAND'&&!t.initial
  &&t.channel==='PowerTaskList'&&t.line>p.line&&t.line<=q.line&&t.causes?.some(f=>
   ['PLAY','POWER'].includes(f.type)&&f.entityId===e.sourceEntityId&&f.cardId===e.sourceCardId&&f.owner===e.context.playerId
    &&f.channel==='PowerTaskList'&&f.line>p.line&&f.line<=t.line
    &&(!q.openFrameIds?.includes(f.frameId)||closedPrimary?.(f))));
}
function verifyLockedDiscoveryUse(action,before,after){
 const e=action.lockedDiscoveryExpected,p=before?.lockedDiscoveryUseProof,q=after?.lockedDiscoveryUseProof;
 if(action.cardId!=='BG34_330'||action.target!=null||e?.schema!=='locked-discovery-use/v1'
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||e.lockedTurns!==1
  ||!Number.isSafeInteger(e.tier)||e.tier<1||e.tier>7
  ||e.castCount!==null&&(!Number.isSafeInteger(e.castCount)||e.castCount<1))return false;
 const c=q?.pendingChoice,s=q?.pendingChoiceScope,
  choiceOpeningConfirmed=!!c&&!!s&&q.lockedOfferTier===e.tier&&!p?.knownChoiceIds?.includes(c.id)
   &&c.complete&&!c.conflict&&c.gameId===e.context.gameId&&c.turn===e.context.turn
   &&c.playerId===e.context.playerId&&(c.sourcePlayerId==null||c.sourcePlayerId===e.context.playerId)
   &&c.sourceEntityId===e.sourceEntityId&&c.source===e.sourceCardId&&c.countMin===1&&c.countMax===1
   &&s.choiceId===c.id&&s.sourceEntityId===e.sourceEntityId&&s.sourceCardId===e.sourceCardId
   &&c.entities.length>0&&new Set(c.entities.map(r=>r.id)).size===c.entities.length
   &&c.entities.every(r=>Number.isSafeInteger(r.id)&&r.id>0&&typeof r.cardId==='string'&&r.cardId.length>0),
  castCompletionConfirmed=verifyHandUse(action,e,p,q,before,after);
 const selections=(q?.lockedSelections||[]).filter(row=>!p?.knownChoiceIds?.includes(row.choiceId)),
  arrivals=selections.filter(row=>row.actualGainConfirmed&&row.tier===e.tier&&row.sourcePlayLine>p.line
   &&row.arrivalLine>p.line&&row.arrivalLine<=q.line),
  actualGainConfirmed=arrivals.length>0&&arrivals.length===selections.length
   &&new Set(arrivals.map(row=>row.arrivalEntityId)).size===arrivals.length
   &&arrivals.every(row=>row.sourcePlayFrameId===arrivals[0].sourcePlayFrameId)
   &&(e.castCount===null?castCompletionConfirmed:arrivals.length===e.castCount);
 if(!castCompletionConfirmed&&!((choiceOpeningConfirmed||actualGainConfirmed)
  &&verifyHandUse(action,e,p,q,before,after,frame=>choiceOpeningConfirmed||frame.frameId===arrivals[0].sourcePlayFrameId)))return false;
 action.lockedDiscoveryUseReceipt={status:actualGainConfirmed?'confirmed-locked-arrival'
  :choiceOpeningConfirmed?'confirmed-choice-opening':'confirmed-current-source-use',
  sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,currentPrefixConfirmed:true,castCount:e.castCount,
  choiceOpeningConfirmed,castCompletionConfirmed,...(choiceOpeningConfirmed?{choiceId:c.id}:{}),
  rewardStatus:actualGainConfirmed?'observed':'unobserved',lockStatus:actualGainConfirmed?'locked':'unobserved',
  actualGainConfirmed,trainingLabel:false,selections,
  scope:'observed source use, choice and locked reward arrival are separate stages; unlock requires fresh options'};
 return true;
}
function verifyPersistentSpellUse(action,before,after){
 const gems=action.cardId==='BG34_689',e=gems?action.persistentShopGemExpected:action.randomShopBuffExpected,
  p=before.persistentSpellUseProof,q=after.persistentSpellUseProof;
 if(e?.schema!==(gems?'persistent-shop-gems-use/v1':'persistent-random-shop-buff-use/v1')||!['BG34_689','BG34_444'].includes(action.cardId)||action.target!=null
  ||e.sourceEntityId!==action.entityId||e.sourceCardId!==action.cardId||!p?.definitionBound||!q?.definitionBound
  ||p.attack!==e.attack||p.health!==e.health)return false;
 const installations=gems?(q.persistent?.entries?.filter(r=>r.sourceEntityId===e.sourceEntityId&&r.cardId===e.sourceCardId
  &&r.effectKind==='refresh-all-shop-gems'&&r.attack===e.attack&&r.health===e.health&&r.enchantmentEntityId!=null
  &&!p.persistent?.entries?.some(old=>old.enchantmentEntityId===r.enchantmentEntityId
   &&(r.sourceFrameId==null||old.sourceFrameId===r.sourceFrameId)))??[])
  :require('./random-refresh-shop').spellInstallations(e,p.randomRefresh,q.randomRefresh),installed=installations[0],
  castCount=e.castCount===undefined?1:e.castCount,
  applications=installations.reduce((n,row)=>n+(row.applications??1),0),
  complete=Number.isSafeInteger(castCount)&&castCount>0&&applications>=castCount;
 // Both counter axes are credited by closed POWER tasks within the original cast.
 const closedPrimary=!gems&&complete&&applications===castCount&&after.entity?.zone==='GRAVEYARD'
  ?frame=>installations.every(row=>row.playFrameId===frame.frameId):null;
 if(!verifyHandUse(action,e,p,q,before,after,closedPrimary))return false;
 action.persistentSpellUseReceipt={status:installed?'confirmed-persistent-installation':'confirmed-current-source-use',sourceEntityId:e.sourceEntityId,sourceCardId:e.sourceCardId,
  currentPrefixConfirmed:true,castCount,persistentEffectConfirmed:complete,
  installationStatus:complete?'complete':installed?(castCount==null?'unknown':'partial'):'unobserved',
  ...(installed?{enchantmentEntityId:installed.enchantmentEntityId,
   enchantmentEntityIds:[...new Set(installations.map(r=>r.enchantmentEntityId))],installations:applications,attack:installed.attack,health:installed.health,
   ...(installed.reused?{reusedEnchantment:true}:{})}:{}),refreshEffectConfirmed:false,actualStatGain:null,trainingLabel:false,
  scope:installed?'actual source use and player-mark contribution; later shop effects require observation'
   :'actual source use only; player attachment, cast callbacks and later shop effects remain unverified'};
 return true;
}
// 铸币：恰好 +amount，不重复到账、不额外扣金币，施放本身不扣生命。
function verifyCoinCast(action, before, after) {
  const expected = action.coinCastExpected;
  if (!expected || !Number.isInteger(expected.amount) || expected.amount <= 0) return 'unobserved';
  if (expected.entityId != null && expected.entityId !== action.entityId) return 'unobserved';
  if (expected.cardId != null && expected.cardId !== action.cardId) return 'unobserved';
  if (!consumedFromHand(action, before, after)) return 'unobserved';
  if (!Number.isFinite(before?.gold) || !Number.isFinite(after?.gold)) return 'unobserved';
  if (after.gold !== before.gold + expected.amount) return 'unobserved';
  if(action.cardId==='BG33_815'){
   const bounty=action.bountyCoinExpected,old=before.bountyCoinProof,next=after.bountyCoinProof;
   const extraCasts=(action.guideSpellExpected?.sources??[]).filter(s=>s.family==='first-spell-repeat')
    .reduce((total,source)=>total+source.extraCasts,0);
   if(bounty?.schemaVersion!==1||bounty.baseAmount!==2||!Array.isArray(bounty.sources)
    ||expected.amount!==2*bounty.castCount||bounty.castCount!==_reqBountyRepeat().castCount(bounty.sources)+extraCasts
    ||!_reqSpellRuntimeContext().receiptMatches(bounty.context,old,next,{required:true}))return 'unobserved';
   for(const proof of[old,next]){
    const spell=proof?.spell;if(spell?.id!==action.entityId||spell.cardId!==action.cardId||spell.controller!==before.entity.controller||spell.bountyMark!==1
     ||!Array.isArray(proof.sources)||proof.sources.some(e=>e.silenced==null||e.dormant==null))return 'unobserved';
    const active=proof.sources.filter(e=>!e.silenced&&!e.dormant);
    if(active.length!==bounty.sources.length||active.some(e=>!bounty.sources.some(s=>s.entityId===e.id&&s.cardId===e.cardId)))return 'unobserved';
   }
   if(bounty.sources.some(source=>!_reqBountyRepeat().verify(source,
     old.sources.find(e=>e.id===source.entityId),next.sources.find(e=>e.id===source.entityId),before.entity.controller,source.casts)))return 'unobserved';
  }
  if (Number.isFinite(before?.heroHealth) && Number.isFinite(after?.heroHealth) && after.heroHealth !== before.heroHealth) {
    // The separate guide receipt verifies the exact damage source and buff marks.
    const damage=action.guideSpellExpected?.dreamDamage;
    if(!damage?.length||damage[0].before.rawHealth!==before.heroHealth
      ||damage.at(-1).after.rawHealth!==after.heroHealth)return 'unobserved';
  }
  return 'confirmed';
}
// +攻击力与圣盾：同一目标实体、同一 cardId/controller、仍在 PLAY，身材至少涨到预期，
// 圣盾在 after 上为真。
function verifyStatsAndKeyword(action, before, after) {
  const expected = action.statsAndKeywordExpected;
  if (!expected || expected.keyword !== 'DIVINE_SHIELD'
    || !Number.isInteger(expected.attack) || expected.attack < 0) return 'unobserved';
  if (expected.targetEntityId != null && expected.targetEntityId !== action.target) return 'unobserved';
  if (!consumedFromHand(action, before, after)) return 'unobserved';
  const a = before?.targetEntity, b = after?.targetEntity;
  if (!a || !b || a.id !== action.target || b.id !== a.id) return 'unobserved';
  if (!a.cardId || a.cardId !== b.cardId || a.controller !== b.controller) return 'unobserved';
  if (a.zone !== 'PLAY' || b.zone !== 'PLAY') return 'unobserved';
  if (![a.attack, a.health, b.attack, b.health].every(Number.isFinite)) return 'unobserved';
  if (b.attack < a.attack + expected.attack) return 'unobserved';
  if (b.health < a.health + (expected.health || 0)) return 'unobserved';
  if (b.divineShield !== true) return 'unobserved';
  return 'confirmed';
}
// 偷取酒馆：只确认"已知前缀"——当时 shop 里这些**具体实体**（cardId + shopOwner + PLAY）
// 离开酒馆，以相同 cardId 进入**本方**手牌（controller === expected.owner、zone === HAND）。
// 刷新出的新酒馆属于独立观测，不在本回执里断言。
function verifyStealShop(action, before, after) {
  if (!consumedFromHand(action, before, after)) return 'unobserved';
  return verifyShopTransfer(action.stealShopExpected,before,after,{whole:true});
}
function verifyShopTransfer(expected,before,after,{whole=false}={}){
  const rows = expected?.rows;
  if (!Array.isArray(rows) || !rows.length) return 'unobserved';
  if (!rows.every(row => Number.isSafeInteger(row.entityId)
    && typeof row.cardId === 'string' && row.cardId)) return 'unobserved';
  if (!Number.isSafeInteger(expected.owner) || expected.owner <= 0) return 'unobserved';
  if (!Number.isSafeInteger(expected.shopOwner) || expected.shopOwner <= 0
    || expected.shopOwner === expected.owner) return 'unobserved';
  // before：这些实体当时确实在**对手**酒馆里、且是同名卡。
  const shopBefore = new Map((before?.shopCards || []).map(e => [e.id, e]));
  for (const row of rows) {
    const seen = shopBefore.get(row.entityId);
    if (!seen || seen.cardId !== row.cardId || seen.controller !== expected.shopOwner
      || seen.zone !== 'PLAY') return 'unobserved';
  }
  // after：同一实体必须以同名卡进入**本方**手牌，并且不再留在酒馆。
  const handAfter = new Map((after?.handCards || []).map(e => [e.id, e]));
  for (const row of rows) {
    const seen = handAfter.get(row.entityId);
    if (!seen || seen.cardId !== row.cardId || seen.controller !== expected.owner
      || seen.zone !== 'HAND') return 'unobserved';
  }
  const shopAfter = new Set((after?.shopCards || []).map(e => e.id));
  if (rows.some(row => shopAfter.has(row.entityId))) return 'unobserved';
  if (whole&&(before?.shop || []).some(id => !shopBefore.has(id))) return 'unobserved';
  return 'confirmed';
}

// Current owned deterministic funding only. Shared by candidate admission and
// short closed-plan seeds; the actual transition still owns payment/callbacks.
function ownedHandReleaseCandidates(candidates,hand,legal,ctx=null){
 const owned=new Map((hand||[]).map(e=>[idOf(e),e.cardId]));
 // Keep target variants: the complete replacement prices where the buff is
 // retained. The common transition owns real consumption and any callbacks.
 return candidates.flatMap(c=>{
  if(c.action?.kind!=='play'||owned.get(c.action.entityId)!==c.action.cardId
   ||c.handEntity!==c.action.entityId||c.addBoard||c.cost!==0||c.action.sacrificesFriendly
   ||!Number.isFinite(c.durationMs)||!(c.durationMs>0)
   ||!legal?.some(row=>require('../actions').matchesLegalAction(c.action,row)))return [];
  const resolved=c.deferredGuideSpell&&ctx?c.candidateForState?.(ctx):c;
  if(!resolved)return [];
  const terminal=resolved.terminalForState&&ctx?resolved.terminalForState(ctx):resolved.terminal,
   boundary=resolved.modelBoundaryForState&&ctx?resolved.modelBoundaryForState(ctx):resolved.modelBoundary;
  return !terminal&&!boundary?[resolved]:[];
 });
}
function ownedCoinCandidates(candidates,hand,legal){
 const owned=new Map((hand||[]).map(e=>[idOf(e),e.cardId])),seen=new Set();
 return candidates.filter(c=>{
  const a=c.action,e=a.coinCastExpected;
  if(a.kind!=='play'||owned.get(a.entityId)!==a.cardId||c.addBoard||c.cost!==0||c.terminal||c.modelBoundary
   ||!Number.isFinite(c.durationMs)||!Number.isSafeInteger(e?.amount)||e.amount<=0
   ||e.entityId!==a.entityId||e.cardId!==a.cardId||seen.has(a.entityId)
   ||!legal?.some(row=>require('../actions').matchesLegalAction(a,row)))return false;
  seen.add(a.entityId);return true;
 });
}
module.exports = { SPECS, buildHandKnownSpellCandidates, definitionBound, liveTextAccepted,captureBountyCoin, consumedFromHand,ownedCoinCandidates,ownedHandReleaseCandidates,
  heroPowerDiscoveryBinding,buildHeroPowerDiscoveryCandidates,validateHeroPowerDiscovery,captureHeroPowerDiscovery,verifyHeroPowerDiscovery,
  combatIncomeBinding,buildCombatIncomeCandidates,validateCombatIncomeUse,captureCombatIncomeUse,verifyCombatIncomeUse,
  combatSpellBinding,buildCombatSpellCandidates,validateCombatSpellUse,captureCombatSpellUse,verifyCombatSpellUse,
  buildRandomStealCandidates,randomStealBinding,randomStealOption,randomStealPendingBound,validateRandomSteal,captureRandomSteal,verifyRandomSteal,
  ordinaryDiscoveryOption,ordinaryDiscoveryPendingBound,retainedDiscoveryCount,
  captureHandUse,verifyHandUse,captureLockedDiscoveryUse,verifyLockedDiscoveryUse,capturePersistentSpellUse,verifyPersistentSpellUse,validateFreeRefreshCast,verifyFreeRefreshCast,
  verifyCoinCast, verifyStatsAndKeyword, verifyStealShop,verifyShopTransfer,transferShopCards };
