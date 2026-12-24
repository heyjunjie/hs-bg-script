'use strict';
const _reqRefreshQuote = () => require('./refresh-quote');
const _reqQuestGrowth=()=>require('./quest-growth-models');
const _reqHealthCost = () => require('./health-cost');
const _reqHeroResourcePlan = () => require('./hero-resource-plan');
const _modUtil = require('node:util');
const _reqHandKnownSpells = () => require('./hand-known-spells');
const _reqSewerActivation = () => require('./sewer-activation');
const _reqUndeadSacrificeModels = () => require('./undead-sacrifice-models');
const _reqSpellRuntimeContext = () => require('./spell-runtime-context');
const _reqTribalBattlecryReplay = () => require('./tribal-battlecry-replay');

const { legalActions } = require('../actions');
const { validateTyraelActivation } = require('./plan-commitment');
const { activationProfile } = require('../data/activated-effects');

function validateCurrentAction(execContext, action) {
 return require('../data/memory-game-binding').withReadScope(execContext.state, () => validateCurrentActionInner(execContext, action));
}
function validateCurrentActionInner(execContext, action) {
    const stale=(message,code='ACTION_STAGE_CHANGED')=>{const error=Error(message);error.code=code;throw error;};
    if(action.forecastOnly)stale('预测中的付费发动不能直接输入；先确认回金并用当前选项重新绑定');
    const options = execContext.state.parser.options;
    if (execContext.state.phase !== 'recruit' || !options || options.sent || !execContext.state.parser.optionsCaughtUp()) {
      stale('动作已失效：局面阶段或合法操作列表已变化');
    }
    if (action.basedOnRevision != null && action.basedOnRevision !== options.seq) stale('动作已失效：合法操作版本已变化');
    const current = legalActions(execContext.state, options,{cardFor:execContext.cardFor}).find(candidate =>
      candidate.kind === action.kind && candidate.entityId === action.entityId
      && (action.optionIndex == null || candidate.optionIndex === action.optionIndex)
      && (action.kind !== 'sell' || action.targetIndex == null || candidate.targetIndex === action.targetIndex));
    if (!current) stale('动作已失效：当前局面不再允许此操作');
    if(action.tavernSpellPurchaseExpected&&!_modUtil.isDeepStrictEqual(action.tavernSpellPurchaseExpected,current.tavernSpellPurchaseExpected))
      stale('动作已失效：酒馆法术或当前购买报价已变化');
    if(action.tavernMinionPurchaseExpected&&!_modUtil.isDeepStrictEqual(action.tavernMinionPurchaseExpected,
      require('./tavern-spell-purchase').quote(execContext.state,current,{cardFor:execContext.cardFor})))
      stale('动作已失效：随从或当前购买报价已变化');
    if(action.upgradeButtonExpected&&!require('./upgrade-refund').validateButton(execContext.state,action))
      stale('动作已失效：当前升本按钮、等级、费用或可用金币已变化');
    if(action.refreshButtonExpected&&!_reqRefreshQuote().validateButton(execContext.state,action,execContext.cardFor))
      stale('动作已失效：当前刷新按钮、支付方式、报价或免费次数已变化');
    if(Object.hasOwn(action,'freezeButtonExpected')&&!require('./plan-commitment').freezeState.validateFreeze(action,execContext.state))
      stale('动作已失效：冻结目标已兑现或当前酒馆有所变化');
    if(action.demonBaitExpected&&!require('./demon-bait-growth').validateAction(execContext.state,action,execContext.cardFor))
      stale('动作已失效：当前饲料库存、刷新费用或恶魔场面已变化');
    if(action.demonBaitCastExpected&&!require('./demon-bait-growth').validateCast(execContext.state,action,execContext.cardFor))
      stale('动作已失效：当前血怒之盾、法术或饲料库存已变化');
    if(action.kind==='activate'&&current.targetZone!==action.targetZone)
      stale('动作已失效：发动目标区域已变化');
    if (!require('../actions').matchesLegalAction(action, current)) {
      stale('动作已失效：选定分支、展示顺序或该分支目标不再合法');
    }
    const cardId = action.cardId || current.cardId;
    if(action.clunkerJunkerExpected&&!_reqSpellRuntimeContext().season15ClunkerJunker().validate(execContext.state,action,execContext.cardFor))
      stale('废铁残械的当前友方机械已变化，重新规划');
    if(action.seasonRoarExpected&&!_reqSpellRuntimeContext().season15Reverberdrake().validate(execContext.state,action,execContext.cardFor))
      stale('混响幼龙的当前目标或战吼次数已变化');
    if(action.kind==='activate'&&require('./season15/activation').supported(cardId)
      &&!require('./season15/activation').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('新版发动的来源、费用或预期影响实体已变化，重新规划','ACTIVATION_STATE_CHANGED');
    if(action.kind==='play'&&require('./surging-scales-receipt').isCard(cardId)
      &&!require('./surging-scales-receipt').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('动作已失效：波涛鳞立的手牌、目标战吼或当前重复次数已变化');
    if(action.kind==='play'&&cardId===_reqTribalBattlecryReplay().SLEEPERS_EMBRACE
      &&!_reqTribalBattlecryReplay().validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('当前沉睡者之拥或友方战吼已变化，重新规划');
    if(action.kind==='play'&&cardId===require('./recruit-deathrattle-replay').CANDLE
      &&!require('./recruit-deathrattle-replay').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('动作已失效：漂浮蜡烛套装的手牌、费用或亡语目标已变化');
    if(action.spendTrinketExpected?.mode==='spent-gold-generated-spell'
      &&!require('./spend-trinket-model').validateSpellbookAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('动作已失效：消费饰品的计数、来源或当前支付费用已变化');
    if(action.spendTrinketExpected?.mode==='spent-gold-trinket-replacement'
      &&!require('./spend-trinket-model').validateReplacementAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('动作已失效：消费饰品的计数、来源或当前支付费用已变化');
    if(action.summonTrinketExpected&&!require('./board-entry').validateSummonReplacement(execContext.state,{...action,cardId},execContext.cardFor))
      stale('动作已失效：召唤饰品的当前计数或来源已变化');
    if(action.copiedFormExpected&&!require('./minion-copy').validate(execContext.state,{...action,cardId},execContext.cardFor))
      stale('复制目标的当前身份、最大属性、伤害或关键词已变化，重新决策');
    if(action.noTargetCopyExpected&&!require('./minion-copy').validateNoTarget(execContext.state,{...action,cardId},execContext.cardFor))
      stale('无目标部署的合法选项或场面已变化，重新规划');
    if(action.kind==='play'&&_reqUndeadSacrificeModels().mawCaster.IDS.has(cardId)
      &&((current.targets||[]).length||action.target!=null||action.mawCasterExpected)
      &&!_reqUndeadSacrificeModels().mawCaster.validate(execContext.state,{...action,cardId},execContext.cardFor))
      stale('噬渊施法者或当前亡灵目标已变化，重新规划');
    if(action.kind==='play'&&require('./graverobber').IDS.has(cardId)
      &&((current.targets||[]).length||action.target!=null||action.graverobberExpected)
      &&!require('./graverobber').validate(execContext.state,{...action,cardId},execContext.cardFor))
      stale('变装盗墓贼或当前亡灵目标已变化，重新规划');
    if(action.playDeathExpected){
      const ctx=_reqSpellRuntimeContext().fromState(execContext.state,execContext.cardFor),
        expected=ctx&&require('./tomb-turning').binding(ctx,action.entityId);
      if(!_modUtil.isDeepStrictEqual(expected,action.playDeathExpected))
        stale('发现所得随从的实体、来源或当回合死亡条件已变化，重新规划');
    }
    if(action.heroPowerDiscoverExpected&&!_reqHandKnownSpells().validateHeroPowerDiscovery(execContext.state,action,execContext.cardFor))
      stale('当前发现技能法术来源或施法链已变化，重新规划');
    if(action.combatIncomeExpected&&!_reqHandKnownSpells().validateCombatIncomeUse(execContext.state,action,execContext.cardFor))
      stale('当前自负来源或施法次数已变化，重新规划');
    if(action.combatSpellExpected&&!_reqHandKnownSpells().validateCombatSpellUse(execContext.state,action,execContext.cardFor))
      stale('当前战斗法术来源、重复次数或已安装效果已变化，重新规划');
    if(action.randomStealExpected&&!_reqHandKnownSpells().validateRandomSteal(execContext.state,action,execContext.cardFor))
      stale('当前偷取来源、酒馆随从或手牌容量已变化，重新规划');
    if(action.spellShopRefreshExpected&&!require('./targeted-shop-refresh').validateSpell(execContext.state,action,execContext.cardFor))
      stale('当前法术商店刷新来源或酒馆已变化，重新规划');
    if(action.discoverExpected?.schema==='ordinary-minion-discover-use/v1'&&!action.guideSpellExpected&&!action.spellCastCounterExpected){
      const ctx=_reqSpellRuntimeContext().fromState(execContext.state,execContext.cardFor);
      if(!ctx||!_reqHandKnownSpells().ordinaryDiscoveryOption(ctx,action,execContext.cards??{getCard:execContext.cardFor}))
        stale('当前发现法术的来源、重复次数或手牌容量已变化，重新规划');
    }
    if(action.heroShopPurchaseExpected&&!_modUtil.isDeepStrictEqual(action.heroShopPurchaseExpected,
      require('./hero-trigger-opportunity').capturePurchaseShopGrowth(execContext.state,action,execContext.cardFor)?.binding))
      stale('购买计数、英雄技能或商店属性已变化，重新规划');
    if(action.questPurchaseGrowthExpected&&!_reqQuestGrowth().purchaseBoardGrowth.validateAction(execContext.state,action,execContext.cardFor))
      stale('购买属性转移来源、友方场面或当前商店已变化，重新规划');
    if(action.cheapPurchaseGrowthExpected&&!_reqQuestGrowth().currentCheapPurchaseGrowth().validate(execContext.state,action,execContext.cardFor))
      stale('海盗增长来源、目标或当前购买报价已变化，重新规划');
    if(action.battlecryPurchaseCreditExpected&&!require('./season15/future-fighter-price').validateCredit(execContext.state,action,execContext.cardFor))
      stale('战吼折扣或当前购买报价已变化，重新规划');
    if(action.questSaleGrowthExpected&&!_reqQuestGrowth().saleShopGrowth.validateAction(execContext.state,action,execContext.cardFor))
      stale('出售来源、任务奖励或商店属性已变化，重新规划');
    if(action.bountyShopSaleExpected&&!_reqRefreshQuote().currentBountyShopSale().validate(execContext.state,action,execContext.cardFor))
      stale('出售来源或悬赏令参数已变化，重新规划');
    if(action.derylHatSaleExpected?.projectedAmount>0){
      const observed=require('./deryl-hat-sale').rebindProjected(execContext.state,action,execContext.cardFor);
      if(observed)action.derylHatSaleExpected=observed;
    }
    if(action.derylHatSaleExpected&&!require('./deryl-hat-sale').validateAction(execContext.state,action,execContext.cardFor))
      stale('出售来源的当前帽子、接收场面或金币已变化，等待重新决策');
    if((action.deferredGoldExpected||require('./deferred-gold-primary').PARENTS[action.cardId])
      &&(!action.deferredGoldExpected||!require('./deferred-gold-primary').validate(execContext.state,action,execContext.cardFor)))
      stale('延迟金币来源、费用或存款已变化，重新规划');
    if(action.scheduledSaleIncomeExpected&&!require('./scheduled-trinket-income').validateSale(execContext.state,action,execContext.cardFor))
      stale('出售来源或下回合金币存款已变化，等待重新决策');
    if(action.purchaseTrinketExpected&&!require('./purchase-trinket-resources').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('购买触发的饰品、计数、种族或手牌容量已变化，等待重新决策');
    if(action.purchaseOutcomeExpected&&!require('./purchase-trinket-outcomes').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('购买触发的饰品、当前分支或场面已变化，等待重新决策');
    if(action.staffOfEnrichmentExpected&&!require('./spell-specialists').staffOfEnrichment.validateAction(execContext.state,action,execContext.cardFor,execContext.cards))
      stale('富足之杖的手牌参数或当前商店已经变化，等待重新决策');
    if(action.battleScarsExpected){
      const ctx=_reqSpellRuntimeContext().fromState(execContext.state,execContext.cardFor);
      if(!ctx||!_modUtil.isDeepStrictEqual(action.battleScarsExpected,require('./battlecry-history-model').battleScarsExpected(ctx,action,execContext.cardFor,null,execContext.cards??undefined)))
        stale('战争之痕载体或战吼历史已变化，等待重新决策');
    }
    if(action.spellSaleExpected&&!require('./spell-sale-resource').validateAction(execContext.state,action,execContext.cardFor,execContext.cards))
      stale('当前法术出售目标、左侧元素或销售资源已变化，等待重新决策');
    if(action.spellQualityActivationExpected&&!require('./activation-model').validateSpellQuality(execContext.state,action,execContext.cardFor))
      stale('当前弃牌法术强化参数已变化，等待重新决策');
    if(action.saleRewardCounterExpected?.sources?.some(source=>source.spellQuality)
      &&!require('./sale-reward-counter').validateSpellQualitySale(execContext.state,action,execContext.cardFor))
      stale('鱼人出售计数或法术增益来源已变化，等待重新规划');
    if(!require('./spell-quality-sale').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('出售法术强化来源或当前参数已变化，等待重新决策');
    if(action.sacrificeExpected&&!require('./activation-model').validateSacrifice(execContext.state,action,execContext.cardFor))
      stale('牺牲发动的当前费用、成长、亡灵目标或来源已变化，等待重新决策');
    if(action.playedCardGrowthExpected?.sources?.some(require('./season15/painter-growth').isSource)
      &&!_reqSpellRuntimeContext().season15Painter().validate(execContext.state,action,execContext.cardFor))
      stale('按等级触发的出牌成长已变化，请按当前来源与目标重新决策');
    if(action.playedCardGrowthExpected?.sources?.some(require('./season15/timewarp-tribal-play').isSource)
      &&!require('./season15/timewarp-tribal-play').validate(execContext.state,action,execContext.cardFor))
      stale('时空随从的出牌成长来源或受益对象已变化，请重新决策');
    if(action.playedCardGrowthExpected?.sources?.some(p=>p.family==='deryl-entry')
      &&!require('./deryl-entry-growth').validateAction(execContext.state,action,execContext.cardFor))
      stale('舞者达瑞尔的当前技能、手牌或帽子数值已变化，等待重新决策');
    if(!require('./elemental-turn-progress').validateAction(execContext.state,action))
      stale('本回合元素计数或手持燃焰的当前参数已变化，等待重新决策');
    if(action.playedCardGrowthExpected?.sources?.some(p=>p.family==='card-played-gift')
      &&!require('./card-played-gift').validateAction(execContext.state,action,execContext.cardFor))
      stale('出牌成长赐福的当前载体、附着来源或属性已变化，等待重新决策');
    if(action.playedCardGrowthExpected?.sources?.some(p=>p.family==='intrinsic-play-growth')
      &&!require('./played-card-growth-model').validateIntrinsic(execContext.state,action,execContext.cardFor))
      stale('卡面出牌成长的当前分支、数值或来源已变化，等待重新决策');
    if((action.playedCardStatsExpected||action.playedDragonGrowthExpected)&&!require('./played-dragon-growth').validate(execContext.state,action,execContext.cardFor))
      stale('出牌增益的当前来源、数值或酒馆目标已变化，等待重新决策');
    if(action.playedCardGrowthExpected?.sources?.some(p=>p.family==='golden-play-trinket'||p.family==='played-leftmost-hand'
      ||require('./played-minion-resource').isSource(p))
      &&!require('./played-card-growth-model').validateGoldenPlay(execContext.state,action,execContext.cardFor))
      stale('出牌成长饰品的当前数值、计数或手牌已变化，等待重新决策');
    if(action.battlecryCallbacksExpected&&!require('./battlecry-callback-receipt').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('共享战吼成长的来源、次数、受益实体或当前局面已变化，等待重新决策');
    if(action.battlecryDiscoveryExpected&&!require('./triple-discovery-receipt').validateBattlecryDiscovery(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('酒馆法术发现的战吼次数或手牌容量已变化，等待重新决策');
    if(action.capacityInvestmentExpected&&!require('./economy-investment').validateCenarius(execContext.state,{...action,cardId},execContext.cardFor))
      stale('古树的智慧的当前费用或来源已变化，重新决策');
    if(action.zergUnlockExpected&&!_modUtil.isDeepStrictEqual(action.zergUnlockExpected,
      _reqHeroResourcePlan().captureZergUnlock(execContext.state,action,execContext.cardFor)?.binding))
      stale('当前异虫解锁阶段、费用或来源已变化，重新规划');
    if(action.heroIncomeExpected&&!_reqHeroResourcePlan().validateHeroIncome(execContext.state,{...action,cardId},execContext.cardFor))
      stale('招财小猪的当前收入、金币或可用状态已变化，等待重新决策');
    if(action.heroPowerScheduleExpected&&!require('./deferred-hero-power-settlement').validateSchedule(execContext.state,{...action,cardId},execContext.cardFor))
      stale('下场战斗技能的当前来源、费用或发动状态已变化，重新决策');
    if(action.heroChoiceExpected&&!require('./hero-choice-opener').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('英雄选择技能的当前来源、费用、资源或选择状态已变化，等待重新决策');
    if(action.randomBoardBuffExpected&&!require('./spell-specialists').randomBoardBuff.validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('定罪的当前来源、增益、目标范围或资源已变化，等待重新决策');
    if((action.fairTradeExpected||action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_084')
      &&!require('./hero-random-exchange').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('交换技能的目标或当前酒馆已变化，等待重新决策');
    if(action.kind==='darkGift'&&!require('./dark-discovery').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('黑暗发现的当前来源、费用、次数或等级范围已变化，等待重新决策');
    if(action.cookiePotExpected&&!require('./cookie-pot').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('汤锅技能的当前费用、剩余次数或投入目标已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_074'&&!require('./eudora-dig-progress').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('挖掘宝藏的当前计数、费用、手牌容量或来源已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_102'&&!require('./find-third-copy').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('三个愿望的当前对子、次数、费用或手牌已变化，等待重新决策');
    if(action.kind==='activate'&&require('./consume-activation').IDS.has(cardId)
      &&!require('./consume-activation').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('吞食发动的当前来源、商店、费用或成长修饰已变化，等待重新决策');
    if(action.kind==='activate'&&_reqSewerActivation().IDS.has(cardId)
      &&!_reqSewerActivation().validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('关键词发动的当前来源、费用、目标或属性已变化，等待重新决策');
    if(action.kind==='activate'&&_reqSewerActivation().TAVERN_IDS.has(cardId)
      &&!_reqSewerActivation().validateTavernAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('商店强化的当前来源、费用、参数或受益实体已变化，等待重新决策');
    if(action.taughtSpellExpected&&!(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_022')
      &&!require('./taught-spell-battlecry').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('已学法术的当前来源、法术身份、倍率或受益场面已变化，等待重新决策');
    if(action.randomRefreshReplayExpected&&!(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_022')
      &&!require('./random-refresh-shop').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('刷新成长战吼的当前来源、目标、费用或倍率已变化，等待重新决策');
    if(action.spellDiscountReplayExpected&&!(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_022')
      &&!require('./hero-damage-discount').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('法术减费战吼的当前来源、目标、费用或倍率已变化，等待重新决策');
    if(action.spendBountyExpected&&!require('./spend-bounty').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('消费产悬赏的当前支付、计数、来源或手牌已变化，等待重新决策');
    if(action.targetBuffExpected?.scope==='fixed-SDK-target-guaranteed-floor'
      &&!require('./capacity-cycle').validateConsume(execContext.state,{...action,cardId},execContext.cardFor))
      stale('心灵泥魔吞食的当前目标、食物或饰品已变化，等待重新决策');
    if(action.spendChestExpected&&!require('./spend-chest').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('消费宝箱的当前支付、计数、来源或手牌已变化，等待重新决策');
    if(action.fundedActivationExpected&&!require('./funded-activation').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('回金成长的当前来源、费用或目标已变化，等待重新决策');
    const aberrationPayout=require('./aberration-payout');
    if((action.kind==='heroPower'&&cardId===aberrationPayout.HERO
      ||action.kind==='activate'&&aberrationPayout.IDS.has(cardId))
      &&!aberrationPayout.validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('弃牌换畸变怪的当前来源、费用、弃牌或容量已变化，等待重新决策');
    if(action.gemQualityReplayExpected&&!require('./gem-quality-replay').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('重触发质量战吼的来源、目标、费用、当前质量或重复来源已变化，等待重新决策');
    if(action.upgradeDiscountExpected&&!(action.upgradeDiscountExpected.replayActor
      ?require('./shudderwock-replay').validateUpgradeReplay(execContext.state,{...action,cardId},execContext.cardFor)
      :require('./upgrade-refund').validateDiscountAction(execContext.state,{...action,cardId},execContext.cardFor)))
      stale('升本减费的来源、目标、重复次数或当前报价已变化，等待重新决策');
    if(action.tribalBattlecryReplayExpected&&!(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_022')
      &&!_reqTribalBattlecryReplay().validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('重触发雏龙战吼的当前来源、目标、费用或重复次数已变化，等待重新决策');
    if(action.tribalBattlecryExpected?.nativePrimary&&!require('./tribal-battlecry').validateNativeAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('原生战吼的当前来源、受益随从或重复次数已变化，等待重新决策');
    if(action.beastChoiceExpected&&!require('./beast-choice').validate(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('机变甲虫的当前抉择、野兽目标或效果参数已变化，等待重新决策');
    if(action.tavernProjectileExpected&&!require('./tavern-projectile').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('子弹上膛的当前来源、费用或酒馆目标已变化，等待重新决策');
    if(action.targetRaceExpected&&!require('./targets').validateTargetRace(execContext.state,{...action,cardId},execContext.cardFor))
      stale('目标的当前种族或种族效果来源已变化，等待重新决策');
    if(action.battlecryReplayExpected&&!require('./battlecry-resource').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('资源战吼的当前来源、目标、费用或手牌容量已变化，等待重新决策');
    if(action.gemQualityExpected&&!require('./gem-quality-battlecry').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('宝石质量战吼的当前来源、质量、参数或重复来源已变化，等待重新决策');
    if(!require('./played-resource-growth').validatePlayedAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('出牌成长的当前来源、类型或增益数值已变化，等待重新决策');
    if(action.undeadBattlecryExpected&&!require('./undead-player-bonus').validateBattlecry(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('亡灵战吼的当前来源、重复次数或受益场面已变化，等待重新决策');
    if(action.butcheringExpected&&!require('./butchering-receipt').validate(execContext.state,{...action,cardId},execContext.cardFor))
      stale('屠戮的实际手牌、亡灵目标或当前增益已变化，重新决策');
    if(cardId==='BG35_MagicItem_733t'&&action.kind==='play'&&!_reqUndeadSacrificeModels().jailerStickerReceipt.validate(execContext.state,{...action,cardId},execContext.cardFor))
      stale('典狱长标签的手牌来源、亡灵目标或入手容量已变化，重新决策');
    if(action.automaticGemExpected&&!require('./automatic-gem-battlecry').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('自动宝石战吼的来源、宝石强度、倍率或受益场面已变化，等待重新决策');
    if(action.bountyPayoutExpected&&!require('./bounty-supply').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('悬赏战吼的当前来源、铜须、手牌或容量已变化，等待重新决策');
    const lifeResource=validateLifeActionPreflight(action,execContext.state,execContext.cardFor);
    if(!lifeResource.ok)stale('当前生命交易的价格、余额、计次或来源已变化，等待重新决策：'+lifeResource.reason);
    const nativeSpell=action.kind==='play'&&require('./spell-action-preflight').nativePrimaryPreflight(cardId);
    if(nativeSpell&&!nativeSpell.validate(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale(nativeSpell.reason);
    if(!require('./wandering-sale').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('产牌出售的当前来源、容量或数量已变化，等待重新决策');
    if(!require('./random-minion-sale').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('随机随从出售的当前来源、种族或容量已变化，等待重新决策');
    if(!require('./gem-sale-resource').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('出售产牌的当前来源或手牌容量已变化，等待重新决策');
    if(!require('./wandering-spell-link').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('联动法术的当前来源组、伙伴或局面已变化，等待重新决策');
    if(!require('./sdk-discard-growth').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('弃牌成长的当前来源、数值或场面已变化，等待重新决策');
    if(!require('./hammer-aura-growth').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('饰品光环的当前来源、计数或附魔已变化，等待重新决策');
    const quilboar=require('./quilboar-cycle');
    if(action.kind==='play'&&!quilboar.validateTrainingAction(execContext.state,{...action,cardId},execContext.cardFor,{cards:execContext.cards}))
      stale('宝石特训的当前分支、宝石质量或抉择触发来源已变化，等待重新决策');
    if(action.kind==='play'&&!quilboar.validateBotanistAction(execContext.state,{...action,cardId},execContext.cardFor,{cards:execContext.cards}))
      stale('新锐植物学家的当前抉择或法术强化数值已变化，等待重新决策');
    if(action.kind==='activate'&&!require('./tavern-steal').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('偷牌的当前来源、费用、商店或容量已变化，等待重新决策');
    const spellPreflight=require('./spell-action-preflight').validate(execContext.state,{...action,cardId},execContext.cardFor,{cards:execContext.cards});
    if(!spellPreflight.ok){
      const why=spellPreflight.reason==='spell-cast-binding-missing'?'施法候选缺少当前绑定，跳过后重新决策：'
        :/unobserved|unmodeled/.test(spellPreflight.reason)?'施法所需的当前信息尚未读全：'
        :'施法的当前来源、分支、目标或回调已变化，重新决策：';
      stale(why+spellPreflight.reason);
    }
    if(action.kind==='heroPower'&&require('./hero-current-stats').IDS.has(cardId)
      &&!require('./hero-current-stats').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('英雄强化的当前技能、等级、数值、费用或所选目标已变化，等待重新决策');
    if(action.goldenExpected?.primary&&!require('./golden-hammer').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('变金的当前来源、目标、形态或属性已变化，等待重新决策');
    if(action.kind==='activate'&&require('./rally-replay').IDS.has(cardId)
      &&!require('./rally-replay').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('发动进击的当前来源、费用、目标、重复次数或受益状态已变化，等待重新决策');
    if(action.kind==='activate'&&require('./activation-gem-payout').IDS.has(cardId)
      &&!require('./activation-gem-payout').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('发动产宝石的当前来源、费用、数量、手牌容量或溢出落点已变化，等待重新决策');
    if(action.kind==='activate'&&require('./activation-spell-payout').IDS.has(cardId)
      &&!require('./activation-spell-payout').validateAction(execContext.state,{...action,cardId},execContext.cardFor))
      stale('发动产法术的当前来源、费用、数量或手牌容量已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='BG31_HERO_003p'
      &&!require('./nobundo-spell-copy').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.lastTavernSpellFor?.()))
      stale('星系投影的技能、费用、上张真实施法记录或手牌容量已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_022'
      &&!require('./shudderwock-replay').validateAction(execContext.state,{...action,cardId},execContext.cardFor,execContext.cards))
      stale('战吼重触发的当前英雄技能、费用、目标或已支持主效果已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='BG31_HERO_006p'&&action.spellDiscountExpected
      &&!_reqHeroResourcePlan().spellDiscountActionValid(execContext.state,action,execContext.cardFor))
      stale('奥术知识的当前费用或商店法术价格已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='BG28_HERO_400p'&&action.randomGoldExpected
      &&!_reqHeroResourcePlan().randomGoldActionValid(execContext.state,action,execContext.cardFor))
      stale('掷骰的当前技能、费用或金币已变化，等待重新决策');
    if(action.kind==='heroPower'&&action.heroRefreshExpected
      &&!_reqHeroResourcePlan().heroRefreshActionValid(execContext.state,action,execContext.cardFor))
      stale('特殊刷新的当前技能、费用或商店已变化，等待重新决策');
    if(action.kind==='heroPower'&&action.heroStockExpected
      &&!_reqHeroResourcePlan().heroStockActionValid(execContext.state,action,execContext.cardFor))
      stale('取牌技能的当前来源、费用、手牌或商店已变化，等待重新决策');
    if(action.kind==='activate'&&action.randomActivationExpected
      &&!require('./activation-random-resource').validateAction(execContext.state,action,execContext.cardFor))
      stale('随机发动的当前费用、数量、来源或手牌容量已变化，等待重新决策');
    if(action.kind==='heroPower'&&cardId==='TB_BaconShop_HP_104'
      &&!require('./cthun-growth').actionStillValid(execContext.state,action,execContext.cardFor)){
      const error=new Error('古神恩典技能来源、成长计数、费用或当前轮已变化，等待重新决策');
      error.code='CTHUN_STATE_CHANGED';error.inputNotStarted=true;throw error;
    }
    if(action.ballerSaleExpected){
      const checked=require('./baller-sale-effect').validateBallerSaleAction({...action,cardId},
        {state:execContext.state,entities:execContext.state.entities,playerId:execContext.state.humanPlayer()?.playerId,
          gold:execContext.state.snapshot()?.me?.gold,cardFor:execContext.cardFor});
      if(!checked.ok){const error=new Error('投球手出售来源、实时参数或受益实体已变化，取消输入并重新决策');
        error.code='BALLER_SALE_STATE_CHANGED';error.inputNotStarted=true;throw error;}
    }
    if (action.kind === 'activate' && activationProfile(cardId)?.kind === 'set-friendly-stats') {
      const checked = validateTyraelActivation({ ...action, cardId }, { entities: execContext.state.entities,
        playerId: execContext.state.humanPlayer()?.playerId, gold: execContext.state.snapshot()?.me?.gold,
        cardFor: execContext.cardFor }, { bind: !action.activationExpected });
      if (!checked.ok) {
        const error = new Error(`发动效果无法安全确认：${checked.reasons.join(',')}`);
        error.code = 'ACTIVATION_STATE_CHANGED';
        error.inputNotStarted = true;
        throw error;
      }
      action.cardId = cardId;
      action.activation = checked.activation;
      action.activationExpected = checked.activationExpected;
    }
}

function validateLifeActionPreflight(action,state,cardFor){
 const H=require('./health-purchase'),raw=state.entities.get(action.entityId),entity=raw&&(state.currentEntity?.(raw)??raw),isBuy=action.kind==='buy'&&(action.healthPurchaseExpected||H.currency(entity)!=='gold'),
  refreshing=action.kind==='refresh',strictRefresh=refreshing&&typeof state.parser?.lifeResourceWatermark==='function',
  freeRefreshCount=refreshing?_reqHealthCost().observedFreeRefreshCount(state,action.entityId):null,
  refresh=refreshing?_reqRefreshQuote():null,
  quote=refresh?.inspect({refreshEntity:entity,playerId:state.humanPlayer?.()?.playerId,
   cardFor,freeRefreshCount,requireAppliedQuote:strictRefresh}),
  isRefresh=refreshing&&(action.healthRefreshExpected||entity?.tags?.CARD_ALTERNATE_COST===1&&quote?.currency!=='gold');
 const reject=reason=>({ok:false,reason}),expected=isBuy?action.healthPurchaseExpected:action.healthRefreshExpected;
 if(!isBuy&&!isRefresh){
  if(strictRefresh){
   if(quote.status!=='bound')return reject(quote.reason);
   if(refresh.freeCreditQuotePending(quote,freeRefreshCount))return reject('refresh-free-credit-quote-pending');
  }
  return {ok:true};
 }
 if(!expected)return reject('life-resource-contract-missing');
 const snapshot=state.snapshot?.(),r=H.observe(state,snapshot),ctx={purchaseResources:r,gameId:state.gameId,turn:state.turn,phase:state.phase,
  round:r.round,playerId:r.owner,botPlayerId:r.shopOwner,rawHealth:r.rawHealth,armor:r.armor,gold:snapshot?.me?.gold,
  board:[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===r.owner&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION').map(e=>state.currentEntity?.(e)??e),
  ...(isBuy?{trinkets:[...state.entities.values()].filter(e=>e.tags?.CONTROLLER===r.owner&&e.tags.ZONE==='PLAY'
   &&e.tags.CARDTYPE==='BATTLEGROUND_TRINKET').map(e=>state.currentEntity?.(e)??e)}:{}),
  freeRefreshCount};
 const current=isBuy?H.check(entity,ctx,{cardFor,action}):_reqHealthCost().refreshResourceCheck({brain:{card:cardFor},ctx,state,action});
 if(!current.allowed||(isBuy?current.currency!=='health':!current.paid))return reject(current.reason||'life-resource-currency-changed');
 const keys=isBuy?['gameId','turn','phase','owner','shopOwner','heroId','heroCardId','rawHealth','armor','price','goldCost','buyerId','entityId','cardId','cardType']:
  ['gameId','turn','phase','owner','heroId','heroCardId','rawHealth','armor','price','goldCost','buttonId','buttonCardId'];
 if(keys.some(k=>current[k]!==expected[k]))return reject('life-resource-current-quote-changed');
 if(isBuy&&!_modUtil.isDeepStrictEqual(current.ashenRewind,expected.ashenRewind))
  return reject('life-resource-current-rewind-source-changed');
 if(isRefresh){
  const counters=q=>JSON.stringify((q.sources||[]).map(s=>[s.entityId,s.cardId,s.owner,s.remaining,s.limit,s.dbfId]).sort((a,b)=>a[0]-b[0]));
  if(counters(current)!==counters(expected))return reject('life-resource-current-counter-changed');
  if(!_modUtil.isDeepStrictEqual(current.soulRewind,expected.soulRewind)
   ||!_modUtil.isDeepStrictEqual(current.ashenRewind,expected.ashenRewind))return reject('life-resource-current-rewind-source-changed');
 }
 if(typeof state.parser?.lifeResourceEvidenceSince==='function'){
  const proof=state.parser.lifeResourceEvidenceSince(expected.lifeObservation);if(!proof.known)return reject(proof.reason);
 }
 return {ok:true};
}

module.exports = { validateCurrentAction, validateLifeActionPreflight };
