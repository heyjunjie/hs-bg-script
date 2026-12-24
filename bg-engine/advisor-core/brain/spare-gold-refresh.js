'use strict';

// The next shop is unknown. This is an information-only fallback after all
// executable strengthening lines have been compared, not a forecasted buff.
function spareGoldRefresh({ gold, boardSize, handSize, handMax=10, legal = [], entities,currentEntity=entity=>entity,
  remainingMs, durationMs, followUpDurationMs = 0, refreshes = 0, frozenTarget = false, pendingDeployment = null, cashout = null,
  pressure = false,freeRefreshCount=null,directedRefresh=null,comparison=null,upgradeCost=null,retainedFruit=null,buffedShopGuard=null,
  ctx=null,cardFor=null }) {
  const refresh = directedRefresh?.action??legal.find(action => action.kind === 'refresh'),typed=!!(refresh?.targetedRefreshExpected||refresh?.randomShopGoldenExpected||refresh?.spellShopRefreshExpected);
  durationMs=directedRefresh?.durationMs??durationMs;
  const expected=refresh?.healthRefreshExpected,paidHealth=expected?.schema==='health-refresh/v1'&&expected.allowed===true&&expected.paid===true
    &&expected.goldCost===0&&expected.buttonId===refresh.entityId&&expected.quote?.status==='bound'&&expected.quote.currency==='health';
  const cost = typed||paidHealth?0:refresh ? currentEntity(entities.get(refresh.entityId))?.tags?.COST : null;
  const reserve = pendingDeployment?.score > 0
    ? Number.isFinite(pendingDeployment.requiredGold) && pendingDeployment.requiredGold >= 0
      ? pendingDeployment.requiredGold : gold : 0;
  const followUpTimeInsufficient=!typed&&followUpDurationMs>0&&Number.isFinite(remainingMs)
    &&remainingMs<durationMs+followUpDurationMs+1200;
  let reason = null;
  if (cashout?.active) reason = '保留收尾时间兑现已观察到的正收益手牌法术';
  else if (!refresh) reason = '当前没有合法刷新';
  else if (!Number.isSafeInteger(cost) || cost < 0) reason = '当前刷新费用未知';
  else if (!Number.isFinite(gold) || gold < 0 || cost > gold) reason = '没有足够的剩余金币';
  else if (!typed&&cost>0&&retainedFruit&&gold-cost<retainedFruit.buyCost)
    reason=`当前店可保留的随从#${retainedFruit.entityId}已获+${retainedFruit.attack}/+${retainedFruit.health}；付${cost}金刷新后余${gold-cost}金，低于随从买价${retainedFruit.buyCost}金，保留下轮选择`;
  else if (!typed&&cost>0&&buffedShopGuard?.preserve)
    reason=buffedShopGuard.reason||`保留已强化酒馆（最高+${buffedShopGuard.maxShopBuff}身材）供当前吞食/养店体系兑现，避免付费刷掉`;
  else if (cost > 0 && pendingDeployment?.requiresTimerConfirmation === true) reason = '先确认已观察到的腾格成长链计时，再比较付费刷新';
  else if (cost > 0 && gold - cost < reserve) reason = '已有正收益手牌部署路线，保留所需金币并等待计时确认';
  else if (frozenTarget) reason = '保留已确认的冻结目标';
  // Under pressure (low health or a late round) the incremental line loses
  // anyway, so one extra roll to find a swing card is worth more than the gold.
  else if (cost > 0 && handSize >= handMax && boardSize >= 7 && refreshes >= (pressure ? 2 : 1))
    reason = '满手满场的一次信息刷新已用完，先腾格兑现手牌再比较新商店';
  else if (!Number.isFinite(durationMs) || durationMs <= 0
    || Number.isFinite(remainingMs) && remainingMs < durationMs + 1200)
    reason = '招募剩余时间不足以刷新并读取新商店';
  else if (followUpTimeInsufficient) reason = '刷新后剩余时间不足以购买或冻结新牌';
  // A zero-cost roll does not deplete gold, so it still needs a finite bound.
  else if (!typed&&cost === 0 && (paidHealth?refreshes>=2:!(Number.isSafeInteger(freeRefreshCount)&&freeRefreshCount>0)&&refreshes>=3)) reason = paidHealth?'本轮付血信息刷新预算已用完':'免费试探刷新次数已用完';
  const audit = { source: refresh?.randomShopGoldenExpected?'owned-random-shop-golden':typed?'owned-targeted-shop-search':'user-spare-gold-no-action', allowed: !reason, cost,
    ...(paidHealth?{healthPaid:true,healthPrice:expected.price,healthCost:expected.cost}:{}),
    ...(retainedFruit?{retainedFruit}:{}),
    ...(buffedShopGuard?.preserve?{buffedShopGuard}:{}),reserve,freeRefreshCount, goldAfterRefresh: Number.isFinite(cost) && Number.isFinite(gold) ? gold - cost : null,
    remainingMs, followUpTimeInsufficient, purpose: 'search-spells-and-minions', informationOnly: true,
    ...(cashout?.active?{cashoutReserveMs:cashout.reserveMs}:{}),
    unseenShopValue: null, reason: reason || '没有可执行的补强动作，用剩余金币寻找法术或随从' };
  if (reason) return { action: null, plan: null, audit };
  const reasons = [];
  if (comparison) {
    const legalBuys = new Set(legal.filter(a => a.kind === 'buy').map(a => a.entityId));
    const heldOffers = new Set((comparison.lines || []).filter(line => line.completion?.closed && !line.diagnosticOnly
      && line.steps?.length === 1 && line.steps[0].kind === 'buy' && legalBuys.has(line.steps[0].entityId)
      && line.resourceOutcome?.boardSize === boardSize && line.resourceOutcome.handSize === handSize + 1)
      .map(line => line.steps[0].entityId));
    if (heldOffers.size) reasons.push(`已比较 ${heldOffers.size} 个买入后留手的报价`);
    if (Number.isSafeInteger(upgradeCost) && upgradeCost > gold)
      reasons.push(`升本需 ${upgradeCost} 金，当前差 ${upgradeCost - gold} 金`);
    if (comparison.searchStatus === 'budget_exhausted' || comparison.timedOut) reasons.push('本次搜索尚未比较完所有路线');
  }
  const recovery=expected?.ashenRewind?'，预计由灰烬腐蚀者回溯':expected?.soulRewind?'，预计由灵魂回溯者恢复':'';
  reasons.push(typed ? refresh.reason : paidHealth ? `以 ${expected.price} 点生命刷新${recovery}`
    : `刷新花 ${cost} 金，余 ${gold - cost} 金`);
  reasons.push(refresh.randomShopGoldenExpected?'变金报价到账后再选牌':'新商店到账后再选牌');
  const action = { ...refresh, spareGoldScout: true, reason: reasons.filter(Boolean).join('；') };
  audit.reason = action.reason;
  const plan=refreshPrefixPlan({action,gold,boardSize,handSize,handMax,cost,durationMs,freeRefreshCount,ctx,cardFor});
  return {action:plan.firstAction,audit,plan};
}

// Both roll policies expose the same payment/capacity prefix. The unseen
// replacement shop has no forecast value or usable projected identities.
function refreshPrefixPlan({action,gold,boardSize,handSize,handMax=10,cost,durationMs,freeRefreshCount=null,ctx=null,cardFor=null}) {
  if(ctx&&cardFor){
    action=require('./refresh-quote').bindRefreshEffects(action,ctx,cardFor);
    action=require('./upgrade-refund').bindRefreshDiscount(action,ctx,cardFor);
  }
  const knownFree=Number.isSafeInteger(freeRefreshCount)&&freeRefreshCount>=0,
    outcome = { gold: gold - cost, boardSize, handSize:handSize-(action.targetedRefreshExpected||action.randomShopGoldenExpected||action.spellShopRefreshExpected?1:0),
      ...(knownFree?{freeRefreshCount:freeRefreshCount-(action.kind==='refresh'&&cost===0&&freeRefreshCount>0?1:0)}:{}) };
  return { steps: [action], firstAction: action, score: 0,
    durationMs, estimatedDurationMs: durationMs,
    completion: { closed: true, obligations: [] },
    searchStatus: 'model_boundary', modelBoundary: action.randomShopGoldenExpected?'random-current-shop-form-requires-observation':'new-shop-unknown',
    resourceOutcome: { ...outcome, boardSlots: 7 - boardSize, handSlots: handMax - outcome.handSize },
    foundationProof: { initial: { gold, boardSize, handSize,...(knownFree?{freeRefreshCount}:{}) }, boardMax: 7, handMax,
      steps: [{ cost, gainGold: 0, ...outcome, known: false }], closed: true },
  };
}

// A known payment payout is a strengthening candidate before information
// scouting. Existing transitions own its counters, arrivals and growth;
// this adapter only exposes the current refresh as their payment action.
function spendGrowthCandidate(ctx,action,cards,durationMs,{spendTrinketEnabled=true,forecastFunding=false}={}){
  const cardFor=id=>cards?.getCard?.(id,false),spendModel=require('./spend-trinket-model'),inspect=(node,allowUnfunded=false)=>{
    const quote=require('./refresh-quote').inspect({refreshEntity:node.refreshEntity,
      playerId:node.playerId,cardFor,requireAppliedQuote:true});
    if(quote.status!=='bound'||quote.currency!=='gold'||quote.cost<=0||!allowUnfunded&&quote.cost>node.gold
      ||quote.entityId!==action.entityId)return null;
    const bounty=require('./spend-bounty').inspect(node,quote.cost,cardFor),
      chest=require('./spend-chest').inspect(node,quote.cost,cardFor),
      payment={action,cost:quote.cost},
      trinket=spendModel.inspectSpendTrinket(node,payment,{cards,enabled:spendTrinketEnabled});
    return require('./economy-investment').goldSpentGrowth.hasGrowth(node,quote.cost,cards)
      ||require('./season15/ordinary-spend-effects').hasPaidTrigger(node,quote.cost,cardFor)
      ||[bounty,chest].some(source=>source.status==='bound'&&source.sources.some(s=>s.triggers>0))
      ||trinket.expected?.triggered&&trinket.recipients.length
      ||spendTrinketEnabled&&spendModel.inspectSpellbook(node,payment,{cards}).triggered?quote:null;
  },quote=inspect(ctx,forecastFunding);
  if(!quote)return null;
  return {action:{...action,cardId:quote.cardId,reason:'刷新支付触发已观察到的资源与成长；实际新商店和奖励到账后重算'},
    cost:quote.cost,utility:0,durationMs,terminal:true,
    modelBoundary:'known-payment-growth-new-shop-unobserved',growthRouteIds:['observed-gold-spend-resource-growth'],
    validate:node=>inspect(node)?.cost===quote.cost,
    apply:draft=>{draft.shop=[];return true;}};
}

function refreshOpportunity(action, state, freeze) {
  if (freeze?.desiredFrozen || state.ctx.retainedShopOffer || state.allShopFrozen
    || state.hand.length >= state.handMax) return 0;
  const cost = action.goldCost;
  if (cost === 0) return 0.6;
  if (state.gold - cost >= state.buyCost) return 0.55;
  // A current free purchase may cover an affordable offer after the refresh.
  if (!action.healthRefreshExpected && !state.timeAssumed && cost <= state.gold
    && state.remainingMs >= action.durationMs + (typeof state.brain?.actionDuration === 'function' ? state.brain.actionDuration('buy') : 1500) + 1200
    && (state.freePurchaseAura?.auras?.some(aura => aura.remaining > 0)
      || require('./hero-trigger-opportunity').freeTavernSpellAvailable(state.ctx, id => state.brain.card(id)))) return 0.25;
  return state.tier >= 3 && state.gold >= 2 ? 0.25 : 0;
}

module.exports = { spareGoldRefresh, refreshPrefixPlan, spendGrowthCandidate, refreshOpportunity };
