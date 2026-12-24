'use strict';
const _reqFundedActivation = () => require('./funded-activation');
const _reqMinionCopy = () => require('./minion-copy');
const _reqBallerSaleEffect = () => require('./baller-sale-effect');
const _reqActions = () => require('../actions');

const { activationProfile, activationRuntime } = require('../data/activated-effects');

// Execution and receipts must interpret the same complete observed tuple.
// In particular, ordinary COST and printed defaults are not Activate costs.
function tyraelParameters(entity) {
  const profile = activationProfile(entity?.cardId), tags = entity?.tags;
  if (profile?.kind !== 'set-friendly-stats' || !tags
    || !Object.hasOwn(tags, 'INTERACTABLE_OBJECT_COST')
    || !Number.isSafeInteger(tags.INTERACTABLE_OBJECT_COST) || tags.INTERACTABLE_OBJECT_COST < 0
    || ![1, 2, 3].every(i => Object.hasOwn(tags, 'TAG_SCRIPT_DATA_NUM_' + i)
      && Number.isSafeInteger(tags['TAG_SCRIPT_DATA_NUM_' + i]) && tags['TAG_SCRIPT_DATA_NUM_' + i] >= 0)) return null;
  const runtime = activationRuntime(entity, profile);
  if (!runtime || !['cost', 'attack', 'health'].every(k => Number.isSafeInteger(runtime[k]))
    || runtime.cost < 0 || runtime.attack < 0 || runtime.health <= 0) return null;
  return { kind: profile.kind, cost: runtime.cost, attack: runtime.attack, health: runtime.health };
}

const sameActivationParameters = (a, b) => !!a && !!b
  && ['kind', 'cost', 'attack', 'health'].every(k => a[k] === b[k]);
const sameActivationEntity = (entity, expected) => !!entity && !!expected
  && entity.id === expected.entityId && entity.cardId === expected.cardId
  && entity.tags?.CONTROLLER === expected.controller && entity.tags.ZONE === expected.zone;

function tyraelTargetEligible(entity, runtime) {
  const attack = entity?.tags?.ATK, health = entity?.tags?.HEALTH, damage = _reqMinionCopy().currentDamage(entity);
  return !!runtime && Number.isSafeInteger(attack) && attack >= 0
    && Number.isSafeInteger(health) && health > 0 && Number.isSafeInteger(damage) && damage >= 0 && damage < health;
}

function tyraelCardMatches(card, cardId) {
  const profile = activationProfile(cardId);
  return profile?.kind === 'set-friendly-stats' && card?.id === cardId
    && card.set === 'Battlegrounds' && card.type === 'Minion'
    && typeof card.text === 'string'
    && card.text.replace(/<\/?[bi]>/gi, '').replace(/\s/g, '')
      === '发动（{2}）：将另一个随从的属性值变为{0}/{1}。'
    && (card.tags?.INTERACTABLE_OBJECT===1||card.mechanics?.includes('INTERACTABLE_OBJECT'))
    && !(card.mechanics||[]).some(tag => ['BATTLECRY', 'CHOOSE_ONE'].includes(tag))
    && [1, 2, 3].every(i => card.tags?.['TAG_SCRIPT_DATA_NUM_' + i] === profile.defaults[i]);
}

function validateTyraelActivation(action, context, { prepare = false, bind = false } = {}) {
  if (action?.kind !== 'activate' || activationProfile(action.cardId)?.kind !== 'set-friendly-stats')
    return { ok: true };
  const reject = reason => ({ ok: false, reasons: [reason] });
  const { entities, playerId, cardFor, gold } = context || {};
  if (!entities?.get || !Number.isSafeInteger(playerId) || playerId <= 0 || typeof cardFor !== 'function')
    return reject('activation-observations-missing');
  const source = entities.get(action.entityId), target = entities.get(action.target);
  const ownedMinion = (entity, id) => entity?.id === id && !!entity.cardId
    && entity.tags?.CONTROLLER === playerId && entity.tags.CARDTYPE === 'MINION';
  if (!ownedMinion(source, action.entityId) || source.cardId !== action.cardId
    || !(prepare ? ['HAND', 'PLAY'] : ['PLAY']).includes(source.tags.ZONE)
    || source.tags.SILENCED === 1 || source.tags.DORMANT === 1 || source.tags.EXHAUSTED === 1)
    return reject('activation-source-changed');
  if (!ownedMinion(target, action.target) || action.target === action.entityId || target.tags.ZONE !== 'PLAY')
    return reject('activation-target-changed');
  if (!tyraelCardMatches(cardFor(source.cardId), source.cardId)) return reject('activation-rule-changed');
  const runtime = tyraelParameters(source);
  if (!runtime) return reject('activation-parameters-unknown');
  if (!sameActivationParameters(action.activation, runtime)) return reject('activation-parameters-changed');
  if (!prepare && (!Number.isSafeInteger(gold) || gold < runtime.cost)) return reject('activation-gold-insufficient');
  const expected = action.activationExpected;
  const targetBefore={attack:target.tags.ATK,health:target.tags.HEALTH,damage:_reqMinionCopy().currentDamage(target)};
  if (!expected && !bind) return reject('activation-identity-unbound');
  if (expected && (!sameActivationParameters(expected.parameters, runtime)
    || !sameActivationEntity({ ...source, tags: { ...source.tags, ZONE: 'PLAY' } }, expected.source)
    || !sameActivationEntity(target, expected.target)
    || !expected.targetBefore||!['attack','health','damage'].every(key=>expected.targetBefore[key]===targetBefore[key])))
    return reject('activation-identity-or-parameters-changed');
  // Target legality is independent of the primary gain; the complete plan
  // compares the stat trade and any expenditure payoff for this exact input.
  if (!tyraelTargetEligible(target, runtime)) return reject('activation-target-stats-unknown');
  const identity = entity => ({ entityId: entity.id, cardId: entity.cardId,
    controller: entity.tags.CONTROLLER, zone: 'PLAY' });
  return { ok: true, activation: { ...runtime }, activationExpected: {
    source: identity(source), target: identity(target),targetBefore,parameters: { ...runtime } } };
}

const sameStep = (a, b) => !!a && !!b && a.kind === b.kind
  && a.entityId === b.entityId
  && (a.cardId == null || b.cardId == null || a.cardId === b.cardId)
  && (a.target == null || a.target === b.target)
  && (a.additionalTarget ?? null) === (b.additionalTarget ?? null)
  && (a.optionIndex == null || a.optionIndex === b.optionIndex)
  && (a.kind !== 'freeze' || a.desiredFrozen == null || a.desiredFrozen === b.desiredFrozen)
  && (a.subOptionIndex == null || a.subOptionIndex === b.subOptionIndex)
  && (a.deferredSubOptionCardId??null)===(b.deferredSubOptionCardId??null);

function growthActionMetadata(action) {
  if (!action) return {};
  const tyrael = action.kind === 'activate' && activationProfile(action.cardId)?.kind === 'set-friendly-stats';
  const growingActivation=action.kind==='activate'&&!!action.activationGrowthExpected
    &&['buff-friendly-minion','demons-consume-tavern'].includes(activationProfile(action.cardId)?.kind);
  // Preserve locally modeled effect obligations through candidate adapters
  // and fresh-option rebinding. Never copy stale legal indexes or targets.
  return {
    ...(action.additionalTarget != null ? { additionalTarget: action.additionalTarget } : {}),
    ...(action.copiedFormExpected?{copiedFormExpected:structuredClone(action.copiedFormExpected)}:{}),
    ...(action.noTargetCopyExpected?{noTargetCopyExpected:structuredClone(action.noTargetCopyExpected)}:{}),
    ...(action.playedCardStatsExpected?{playedCardStatsExpected:structuredClone(action.playedCardStatsExpected)}:{}),
    ...(action.statQuestExpected?{statQuestExpected:structuredClone(action.statQuestExpected)}:{}),
    ...(action.playedDragonGrowthExpected?{playedDragonGrowthExpected:structuredClone(action.playedDragonGrowthExpected)}:{}),
    ...(action.heroChoiceExpected?{heroChoiceExpected:structuredClone(action.heroChoiceExpected)}:{}),
    ...(action.cookiePotExpected?{cookiePotExpected:structuredClone(action.cookiePotExpected)}:{}),
    ...(action.fairTradeExpected?{fairTradeExpected:structuredClone(action.fairTradeExpected)}:{}),
    ...(action.saleRewardCounterExpected?{saleRewardCounterExpected:structuredClone(action.saleRewardCounterExpected)}:{}),
    ...(action.purchaseTrinketExpected?{purchaseTrinketExpected:structuredClone(action.purchaseTrinketExpected)}:{}),
    ...(action.purchaseOutcomeExpected?{purchaseOutcomeExpected:structuredClone(action.purchaseOutcomeExpected)}:{}),
    ...(action.heroShopPurchaseExpected?{heroShopPurchaseExpected:structuredClone(action.heroShopPurchaseExpected)}:{}),
    ...(action.randomStealExpected?{randomStealExpected:structuredClone(action.randomStealExpected)}:{}),
    ...(action.spellShopRefreshExpected?{spellShopRefreshExpected:structuredClone(action.spellShopRefreshExpected)}:{}),
    ...(action.mawCasterExpected?{mawCasterExpected:structuredClone(action.mawCasterExpected)}:{}),
    ...(action.graverobberExpected?{graverobberExpected:structuredClone(action.graverobberExpected)}:{}),
    ...(action.playDeathExpected?{playDeathExpected:structuredClone(action.playDeathExpected)}:{}),
    ...(action.heroPowerDiscoverExpected?{heroPowerDiscoverExpected:structuredClone(action.heroPowerDiscoverExpected)}:{}),
    ...(action.combatIncomeExpected?{combatIncomeExpected:structuredClone(action.combatIncomeExpected)}:{}),
    ...(action.combatSpellExpected?{combatSpellExpected:structuredClone(action.combatSpellExpected)}:{}),
    ...(action.allianceChoiceStats?{allianceChoiceStats:structuredClone(action.allianceChoiceStats)}:{}),
    ...(action.bountyCoinExpected?{bountyCoinExpected:structuredClone(action.bountyCoinExpected)}:{}),
    ...(action.goldCapCastExpected?{goldCapCastExpected:structuredClone(action.goldCapCastExpected)}:{}),
    ...(action.capacityInvestmentExpected?{capacityInvestmentExpected:structuredClone(action.capacityInvestmentExpected)}:{}),
    ...(action.quilboarGoldCapExpected?{quilboarGoldCapExpected:structuredClone(action.quilboarGoldCapExpected)}:{}),
    ...(action.discardCapacityExpected?{discardCapacityExpected:structuredClone(action.discardCapacityExpected)}:{}),
    ...(action.spellQualityActivationExpected?{spellQualityActivationExpected:structuredClone(action.spellQualityActivationExpected)}:{}),
    ...(action.spellQualitySaleExpected?{spellQualitySaleExpected:structuredClone(action.spellQualitySaleExpected)}:{}),
    ...(action.lockedDiscoveryExpected?{lockedDiscoveryExpected:structuredClone(action.lockedDiscoveryExpected)}:{}),
    ...(action.randomShopBuffExpected?{randomShopBuffExpected:structuredClone(action.randomShopBuffExpected)}:{}),
    ...(action.keywordStewExpected?{keywordStewExpected:structuredClone(action.keywordStewExpected)}:{}),
    ...(action.surgingScalesExpected?{surgingScalesExpected:structuredClone(action.surgingScalesExpected)}:{}),
    ...(action.deathrattleReplayExpected?{deathrattleReplayExpected:structuredClone(action.deathrattleReplayExpected)}:{}),
    ...(action.staffOfEnrichmentExpected?{staffOfEnrichmentExpected:structuredClone(action.staffOfEnrichmentExpected)}:{}),
    ...(action.persistentShopGemExpected?{persistentShopGemExpected:structuredClone(action.persistentShopGemExpected)}:{}),
    ...(action.scoutSaleExpected?{scoutSaleExpected:structuredClone(action.scoutSaleExpected)}:{}),
    ...(action.sharkSaleExpected?{sharkSaleExpected:structuredClone(action.sharkSaleExpected)}:{}),
    ...(action.upgradeRefundExpected?{upgradeRefundExpected:structuredClone(action.upgradeRefundExpected)}:{}),
    ...(action.upgradeDiscountExpected?{upgradeDiscountExpected:structuredClone(action.upgradeDiscountExpected)}:{}),
    ...(action.undeadBattlecryExpected?{undeadBattlecryExpected:structuredClone(action.undeadBattlecryExpected)}:{}),
    ...(action.butcheringExpected?{butcheringExpected:structuredClone(action.butcheringExpected)}:{}),
    ...(action.jailerStickerExpected?{jailerStickerExpected:structuredClone(action.jailerStickerExpected)}:{}),
    ...(action.wanderingSaleExpected?{wanderingSaleExpected:structuredClone(action.wanderingSaleExpected)}:{}),
    ...(action.randomMinionSaleExpected?{randomMinionSaleExpected:structuredClone(action.randomMinionSaleExpected)}:{}),
    ...(action.wanderingUseExpected?{wanderingUseExpected:structuredClone(action.wanderingUseExpected)}:{}),
    ...(action.heroIncomeExpected?{heroIncomeExpected:structuredClone(action.heroIncomeExpected)}:{}),
    ...(action.heroPowerScheduleExpected?{heroPowerScheduleExpected:structuredClone(action.heroPowerScheduleExpected)}:{}),
    ...(action.zergUnlockExpected?{zergUnlockExpected:structuredClone(action.zergUnlockExpected)}:{}),
    ...(action.digProgressExpected?{digProgressExpected:structuredClone(action.digProgressExpected)}:{}),
    ...(action.findThirdExpected?{findThirdExpected:structuredClone(action.findThirdExpected)}:{}),
    ...(action.findThirdMergeProjection?{findThirdMergeProjection:structuredClone(action.findThirdMergeProjection)}:{}),
    ...(action.demonBaitExpected?{demonBaitExpected:structuredClone(action.demonBaitExpected)}:{}),
    ...(action.demonBaitCastExpected?{demonBaitCastExpected:structuredClone(action.demonBaitCastExpected)}:{}),
    ...(action.kind === 'freeze' && typeof action.desiredFrozen === 'boolean' ? { desiredFrozen: action.desiredFrozen } : {}),
    ...(action.kind==='heroPower'&&action.cardId==='TB_BaconShop_HP_104'&&action.cthunGrowthExpected
      ?{cthunGrowthExpected:structuredClone(action.cthunGrowthExpected)}:{}),
    ...(action.spellDiscountExpected?{spellDiscountExpected:structuredClone(action.spellDiscountExpected)}:{}),
    ...(action.randomGoldExpected?{randomGoldExpected:structuredClone(action.randomGoldExpected)}:{}),
    ...(action.heroRefreshExpected?{heroRefreshExpected:structuredClone(action.heroRefreshExpected)}:{}),
    ...(action.heroStockExpected?{heroStockExpected:structuredClone(action.heroStockExpected)}:{}),
    ...(action.randomActivationExpected?{randomActivationExpected:structuredClone(action.randomActivationExpected)}:{}),
    ...(action.kind==='heroPower'&&action.cardId==='BG31_HERO_003p'&&action.nobundoSpellCopyExpected
      ?{nobundoSpellCopyExpected:structuredClone(action.nobundoSpellCopyExpected)}:{}),
    ...(action.kind==='heroPower'&&action.cardId==='TB_BaconShop_HP_022'
      ?{...(action.battlecryReplayActor?{battlecryReplayActor:structuredClone(action.battlecryReplayActor)}:{}),
        ...(action.shudderActorExpected?{shudderActorExpected:structuredClone(action.shudderActorExpected)}:{})}:{}),
    ...(action.kind==='activate' && action.activation ? { activation: structuredClone(action.activation) } : {}),
    ...(growingActivation?{activationGrowthExpected:structuredClone(action.activationGrowthExpected)}:{}),
    ...(action.sewerActivationExpected?{sewerActivationExpected:structuredClone(action.sewerActivationExpected),activation:structuredClone(action.activation)}:{}),
    ...(action.tavernActivationExpected?{tavernActivationExpected:structuredClone(action.tavernActivationExpected),activation:structuredClone(action.activation)}:{}),
    ...(action.taughtSpellExpected?{taughtSpellExpected:structuredClone(action.taughtSpellExpected)}:{}),
    ...(action.randomRefreshReplayExpected?{randomRefreshReplayExpected:structuredClone(action.randomRefreshReplayExpected)}:{}),
    ...(action.spellDiscountReplayExpected?{spellDiscountReplayExpected:structuredClone(action.spellDiscountReplayExpected)}:{}),
    ...(action.battlecryCallbacksExpected?{battlecryCallbacksExpected:structuredClone(action.battlecryCallbacksExpected)}:{}),
    ...(tyrael && action.activationExpected ? { activationExpected: structuredClone(action.activationExpected) } : {}),
    ...(action.subOptionCardId ? { subOptionCardId: action.subOptionCardId } : {}),
    ...(action.spellSource != null ? { spellSource: action.spellSource } : {}),
    ...(action.growthRouteIds?.length ? { growthRouteIds: [...action.growthRouteIds] } : {}),
    ...(action.guideRouteIds?.length?{guideRouteIds:[...action.guideRouteIds],strategySource:action.strategySource,
      strategySourceSha256:action.strategySourceSha256}:{}),
    ...(action.relatedCardEvidence?.length?{relatedCardEvidence:structuredClone(action.relatedCardEvidence)}:{}),
    ...(action.spellGrowthExpected ? { spellGrowthExpected: structuredClone(action.spellGrowthExpected) } : {}),
    ...(action.guideSpellExpected ? { guideSpellExpected: structuredClone(action.guideSpellExpected) } : {}),
    ...(action.spellCastCounterExpected ? { spellCastCounterExpected: structuredClone(action.spellCastCounterExpected) } : {}),
    ...(action.bloodGemPayoutExpected ? { bloodGemPayoutExpected: structuredClone(action.bloodGemPayoutExpected) } : {}),
    ...(action.knownSpellPayoutExpected ? { knownSpellPayoutExpected: structuredClone(action.knownSpellPayoutExpected) } : {}),
    ...(action.knownGemSaleExpected ? { knownGemSaleExpected: structuredClone(action.knownGemSaleExpected) } : {}),
    ...(action.knownSaleResourceExpected ? { knownSaleResourceExpected: structuredClone(action.knownSaleResourceExpected) } : {}),
    ...(action.aberrationPayoutExpected ? { aberrationPayoutExpected: structuredClone(action.aberrationPayoutExpected) } : {}),
    ...(action.bountyPayoutExpected ? { bountyPayoutExpected: structuredClone(action.bountyPayoutExpected) } : {}),
    ...(action.spendBountyExpected ? { spendBountyExpected: structuredClone(action.spendBountyExpected) } : {}),
      ...(action.spendChestExpected ? { spendChestExpected: structuredClone(action.spendChestExpected) } : {}),
    ...(action.forecastOnly ? { forecastOnly: true } : {}),
    ...(action.fundedActivationExpected ? { fundedActivationExpected: structuredClone(action.fundedActivationExpected) } : {}),
    ...(action.gemQualityExpected ? { gemQualityExpected: structuredClone(action.gemQualityExpected) } : {}),
    ...(action.gemQualityReplayExpected ? { gemQualityReplayExpected: structuredClone(action.gemQualityReplayExpected) } : {}),
    ...(action.minionAcquisitionExpected ? { minionAcquisitionExpected: structuredClone(action.minionAcquisitionExpected) } : {}),
    ...(action.eonarExpected ? { eonarExpected: structuredClone(action.eonarExpected) } : {}),
    ...(action.resourceGrowthExpected ? { resourceGrowthExpected: structuredClone(action.resourceGrowthExpected) } : {}),
    ...(action.kind==='buy'&&action.healthPurchaseExpected?{healthPurchaseExpected:structuredClone(action.healthPurchaseExpected)}:{}),
    ...(action.kind==='buy'&&action.ashenPurchaseExpected?{ashenPurchaseExpected:structuredClone(action.ashenPurchaseExpected)}:{}),
    ...(action.kind==='refresh'&&action.healthRefreshExpected?{healthRefreshExpected:structuredClone(action.healthRefreshExpected)}:{}),
    ...((action.kind==='refresh'||action.heroRefreshExpected)&&action.cheeseWheelExpected?{cheeseWheelExpected:structuredClone(action.cheeseWheelExpected)}:{}),
    ...(action.kind==='refresh'&&action.refreshPoolExpected?{refreshPoolExpected:structuredClone(action.refreshPoolExpected)}:{}),
    ...(action.kind==='refresh'&&action.timewarpedLooterExpected?{timewarpedLooterExpected:structuredClone(action.timewarpedLooterExpected)}:{}),
    ...(action.magneticEmpowerExpected ? { magneticEmpowerExpected: structuredClone(action.magneticEmpowerExpected) } : {}),
    ...(action.battlecryReplayExpected ? { battlecryReplayExpected: structuredClone(action.battlecryReplayExpected) } : {}),
    ...(action.rallyReplayExpected ? { rallyReplayExpected: structuredClone(action.rallyReplayExpected) } : {}),
    ...(action.beastChoiceExpected ? { beastChoiceExpected: structuredClone(action.beastChoiceExpected) } : {}),
    ...(action.tavernProjectileExpected ? { tavernProjectileExpected: structuredClone(action.tavernProjectileExpected) } : {}),
    ...(action.spellSaleExpected ? { spellSaleExpected: structuredClone(action.spellSaleExpected) } : {}),
    ...(action.targetRaceExpected ? { targetRaceExpected: structuredClone(action.targetRaceExpected) } : {}),
    ...(action.spellSaleSideExpected ? { spellSaleSideExpected: structuredClone(action.spellSaleSideExpected) } : {}),
    ...(action.consumeActivationExpected ? { consumeActivationExpected: structuredClone(action.consumeActivationExpected),activation:structuredClone(action.activation) } : {}),
    ...(action.rallyResourceExpected ? { rallyResourceExpected: structuredClone(action.rallyResourceExpected) } : {}),
    ...(action.heroStatsExpected ? { heroStatsExpected: structuredClone(action.heroStatsExpected) } : {}),
    ...(action.deferredSubOptionCardId ? {deferredSubOptionCardId:action.deferredSubOptionCardId} : {}),
    ...(action.shopGrowthExpected ? { shopGrowthExpected: structuredClone(action.shopGrowthExpected) } : {}),
    ...(action.targetBuffExpected ? { targetBuffExpected: structuredClone(action.targetBuffExpected) } : {}),
    ...(action.tribalBattlecryExpected ? { tribalBattlecryExpected: structuredClone(action.tribalBattlecryExpected) } : {}),
    ...(action.automaticGemExpected ? { automaticGemExpected: structuredClone(action.automaticGemExpected) } : {}),
    ...(action.tribalBattlecryReplayExpected ? { tribalBattlecryReplayExpected: structuredClone(action.tribalBattlecryReplayExpected) } : {}),
    ...(action.gemTransferExpected ? { gemTransferExpected: structuredClone(action.gemTransferExpected) } : {}),
    ...(action.discardRewardExpected ? { discardRewardExpected: structuredClone(action.discardRewardExpected) } : {}),
    ...(action.spendTrinketExpected ? { spendTrinketExpected: structuredClone(action.spendTrinketExpected) } : {}),
    ...(action.activationNativeStatsExpected ? { activationNativeStatsExpected: structuredClone(action.activationNativeStatsExpected) } : {}),
    ...(action.sacrificeExpected ? { sacrificeExpected: structuredClone(action.sacrificeExpected) } : {}),
    ...(action.playedCardGrowthExpected ? { playedCardGrowthExpected: structuredClone(action.playedCardGrowthExpected) } : {}),
    ...(action.derylHatSaleExpected ? { derylHatSaleExpected: structuredClone(action.derylHatSaleExpected) } : {}),
    ...(action.questSaleGrowthExpected ? { questSaleGrowthExpected: structuredClone(action.questSaleGrowthExpected) } : {}),
    ...(action.bountyShopSaleExpected ? { bountyShopSaleExpected: structuredClone(action.bountyShopSaleExpected) } : {}),
    ...(action.questPurchaseGrowthExpected ? { questPurchaseGrowthExpected: structuredClone(action.questPurchaseGrowthExpected) } : {}),
    ...(action.cheapPurchaseGrowthExpected ? { cheapPurchaseGrowthExpected: structuredClone(action.cheapPurchaseGrowthExpected) } : {}),
    ...(action.battlecryPurchaseCreditExpected ? { battlecryPurchaseCreditExpected: structuredClone(action.battlecryPurchaseCreditExpected) } : {}),
    ...(action.deferredGoldExpected ? { deferredGoldExpected: structuredClone(action.deferredGoldExpected) } : {}),
    ...(action.scheduledSaleIncomeExpected ? { scheduledSaleIncomeExpected: structuredClone(action.scheduledSaleIncomeExpected) } : {}),
    ...(action.qualityAuraEntryExpected ? { qualityAuraEntryExpected: structuredClone(action.qualityAuraEntryExpected) } : {}),
    ...(action.battleScarsExpected ? { battleScarsExpected: structuredClone(action.battleScarsExpected) } : {}),
    ...(action.battlecryHistoryExpected ? { battlecryHistoryExpected: structuredClone(action.battlecryHistoryExpected) } : {}),
    ...(action.goldenExpected ? { goldenExpected: structuredClone(action.goldenExpected) } : {}),
    ...(action.replacementExpected ? { replacementExpected: structuredClone(action.replacementExpected) } : {}),
    ...(action.bouncerExpected ? { bouncerExpected: structuredClone(action.bouncerExpected) } : {}),
    ...(action.originalCopyExpected ? { originalCopyExpected: structuredClone(action.originalCopyExpected) } : {}),
    ...(action.zerekCopyExpected ? { zerekCopyExpected: structuredClone(action.zerekCopyExpected) } : {}),
    ...(action.magneticExpected ? { magneticExpected: structuredClone(action.magneticExpected) } : {}),
    ...(action.tripleExpected ? { tripleExpected: structuredClone(action.tripleExpected) } : {}),
    ...(action.tavernStealExpected ? { tavernStealExpected: structuredClone(action.tavernStealExpected) } : {}),
    ...(action.tavernStealOutcomeReceipts ? { tavernStealOutcomeReceipts: structuredClone(action.tavernStealOutcomeReceipts),activation:structuredClone(action.activation) } : {}),
    ...(action.purchaseGrowthExpected ? { purchaseGrowthExpected: structuredClone(action.purchaseGrowthExpected) } : {}),
    ...(action.purchaseCopyExpected ? { purchaseCopyExpected: structuredClone(action.purchaseCopyExpected) } : {}),
    ...(action.ballerSaleExpected ? { ballerSaleExpected: structuredClone(action.ballerSaleExpected) } : {}),
    // 手中"已建模效果"法术的期望回执。它们挂在 action 上（turn-planner 只从
    // candidate.action 起），承诺步骤也必须原样保留，否则执行/回执两侧看到的是
    // 同一动作却少了义务字段。
    ...(action.coinCastExpected ? { coinCastExpected: structuredClone(action.coinCastExpected) } : {}),
    ...(action.freeRefreshExpected ? { freeRefreshExpected: structuredClone(action.freeRefreshExpected) } : {}),
    ...(action.consumeSpellExpected ? { consumeSpellExpected: structuredClone(action.consumeSpellExpected) } : {}),
    ...(action.randomShopGoldenExpected ? { randomShopGoldenExpected: structuredClone(action.randomShopGoldenExpected) } : {}),
    ...(action.targetedRefreshExpected ? { targetedRefreshExpected: structuredClone(action.targetedRefreshExpected) } : {}),
    ...(action.statsAndKeywordExpected ? { statsAndKeywordExpected: structuredClone(action.statsAndKeywordExpected) } : {}),
    ...(action.stealShopExpected ? { stealShopExpected: structuredClone(action.stealShopExpected) } : {}),
    ...(action.discoverExpected ? { discoverExpected: structuredClone(action.discoverExpected) } : {}),
  };
}

function startCommitment(plan, state) {
  if (plan?.diagnosticOnly === true) throw new Error('diagnostic-only-plan');
  if (!plan?.completion?.closed || plan.completion.obligations?.length
    || !Array.isArray(plan.steps) || plan.steps.length < 2)
    throw new Error('commitment-requires-closed-multistep-plan');
  const steps = plan.steps.map(step => {
    const check = validateTyraelActivation(step, state, { prepare: true, bind: true });
    if (!check.ok) throw new Error(check.reasons.join(','));
    return { ...step, ...growthActionMetadata(step), ...(check.activation ? {
      activation: check.activation, activationExpected: check.activationExpected } : {}) };
  });
  return { status: 'active', planId: plan.planId ?? null,
    gameId: state.gameId, turn: state.turn, steps,
    nextIndex: 0, reasons: [], ownerPid: process.pid,
    commitmentId: require('crypto').randomUUID(),
    controlEpoch: state.controlEpoch, strategyEpoch: state.strategyEpoch,
    ownerPlayerId: state.playerId,
    minBoardSize: state.boardSize ?? state.board?.length ?? null,
    initialBoardEntities:(state.board||[]).map(e=>({id:e.id??e.entityId,cardId:e.cardId})),
    observedRefillPolicy: plan.observedRefillPolicy ? structuredClone(plan.observedRefillPolicy) : null,
    growthCashoutClosures: structuredClone(plan.growthCashoutClosures||[]),cashoutProofRows:structuredClone(plan.foundationProof?.steps||[]),confirmedSteps: [] };
}

function advanceCommitment(commitment, receipt, snapshot) {
  if (!commitment || commitment.status !== 'active') return commitment;
  const next = commitment.steps[commitment.nextIndex];
  // Option indexes belong to one options revision; resolveCommitment already
  // rebound the same entity and target against the fresh legal list.
  if (!sameStep({ ...next, optionIndex: null }, receipt) || receipt.result !== 'ok'
    || !['confirmed', 'not-applicable'].includes(receipt.effectStatus)
    || next.ballerSaleExpected&&!_reqBallerSaleEffect().ballerReceiptMatches(receipt,next.ballerSaleExpected))
    return { ...commitment, status: 'blocked',
      reasons: ['step-receipt-or-effect-unconfirmed'] };
  const nextIndex = commitment.nextIndex + 1;
  const advanced={ ...commitment,...observedMergeProgress(commitment,receipt), nextIndex,
    confirmedSteps: [...(commitment.confirmedSteps || []), confirmedStep(receipt)],
    status: nextIndex === commitment.steps.length ? 'completed' : 'active' };
  return finishPaidGrowthPrefix(commitment,advanced,snapshot)||advanced;
}

function finishPaidGrowthPrefix(c,next,snapshot){
 const settled=_reqFundedActivation().settledPrefix(c,next,snapshot);
 if(!settled)return null;
 const prefix=c.steps.slice(0,next.nextIndex);
 return {...next,status:'completed',steps:prefix,originalPlannedSteps:c.steps,
  detachedOptionalSteps:structuredClone(c.steps.slice(next.nextIndex)),remainingObligations:[],
  requiredEntities:prefix.slice(1).map(a=>a.entityId).filter(id=>id!=null),settledPaidGrowth:settled,
  completionEvidence:'observed-paid-growth-before-independent-tail'};
}

function confirmedStep(receipt) {
  return {kind:receipt.kind,entityId:receipt.entityId,cardId:receipt.cardId,
    ...(receipt.additionalTarget != null ? { additionalTarget: receipt.additionalTarget } : {}),
    target:receipt.target??null,result:receipt.result,effectStatus:receipt.effectStatus,
    receiptLevel:receipt.receiptLevel,actionAttemptId:receipt.actionAttemptId,
    ...(receipt.saleResourceReceipt?{saleResourceReceipt:structuredClone(receipt.saleResourceReceipt)}:{}),
    ...(receipt.generatedAcquisitionReceipt?{generatedAcquisitionReceipt:structuredClone(receipt.generatedAcquisitionReceipt)}:{}),
    ...(receipt.purchaseTrinketReceipt?{purchaseTrinketReceipt:structuredClone(receipt.purchaseTrinketReceipt)}:{}),
    ...(receipt.recruitDeathGrowthReceipt?{recruitDeathGrowthReceipt:structuredClone(receipt.recruitDeathGrowthReceipt)}:{}),
    ...(receipt.butcheringReceipt?{butcheringReceipt:structuredClone(receipt.butcheringReceipt)}:{}),
    ...(receipt.discardGemReceipt?{discardGemReceipt:structuredClone(receipt.discardGemReceipt)}:{}),
    ...(receipt.recruitDeathCreationReceipt?{recruitDeathCreationReceipt:structuredClone(receipt.recruitDeathCreationReceipt)}:{}),
    ...(receipt.tripleAcquisitionReceipt?{tripleAcquisitionReceipt:structuredClone(receipt.tripleAcquisitionReceipt)}:{})};
}

// Only copies from the original board change the original sale obligation.
// The shared acquisition receipt already proves their actual merge; a search
// projection never reduces this minimum, and later played bodies do not count.
function observedMergeProgress(c,receipt){
 const recruitDeathCopies=receipt.receiptLevel==='sendOption'
  ?(receipt.recruitDeathCreationReceipt?.sourceArrivals||[]).flatMap(({generatedAcquisitionReceipt:merge})=>
   merge?.status==='confirmed'?merge.consumedBoardCopies.filter(copy=>copy.controller===c.ownerPlayerId):[])
  :[];
 const consumed=[...(receipt.generatedAcquisitionReceipt?.consumedBoardCopies||[]),
   ...(receipt.purchaseTrinketReceipt?.generatedAcquisitionReceipt?.consumedBoardCopies||[]),
   ...(receipt.saleResourceReceipt?.consumedBoardCopies||[]),...(receipt.tripleAcquisitionReceipt?.consumedBoardCopies||[]),
   ...recruitDeathCopies],
  seen=new Set(c.observedMergedBoardEntityIds||[]),fresh=[...new Map(consumed.filter(e=>!seen.has(e.id)
   &&c.initialBoardEntities?.some(old=>old.id===e.id&&old.cardId===e.cardId)).map(e=>[e.id,e])).values()];
 if(!fresh.length)return {};
 return {minBoardSize:c.minBoardSize-fresh.length,
  observedMergedBoardEntityIds:[...seen,...fresh.map(e=>e.id)]};
}

function observeAcquisition(commitment,row,playerId){
 if(!commitment||!['trinketHandArrival','purchaseResourceObservation','actionEffectObservation','recruitDeathCreationObservation',
  'azerothGlobeDiscovery','azerothGlobeMergeObservation','openingTrinketDiscovery','openingTrinketMergeObservation'].includes(row?.type)
  ||row.owner!==playerId||row.gameId!==commitment.gameId||row.arrivalTurn!==commitment.turn)return commitment;
 let evidence=row;
 if(row.actionAttemptId&&(row.type==='recruitDeathCreationObservation'||row.type==='actionEffectObservation'&&row.action?.recruitDeathCreationReceipt)){
  const attempt=commitment.confirmedSteps?.find(r=>r.actionAttemptId===row.actionAttemptId&&r.receiptLevel==='sendOption'
   &&r.effectStatus==='confirmed'&&r.result==='ok');
  const deathReceipt=row.type==='recruitDeathCreationObservation'?attempt&&row.receipt:
   row.receiptLevel==='sendOption'&&row.effectStatus==='confirmed'
    &&(attempt||commitment.recoveryAttempt?.actionAttemptId===row.actionAttemptId)&&row.action.recruitDeathCreationReceipt;
  if(deathReceipt&&commitment.status==='active')
   evidence={...row,receiptLevel:'sendOption',recruitDeathCreationReceipt:deathReceipt};
 }
 if(evidence.generatedAcquisitionReceipt?.status!=='confirmed'&&!evidence.recruitDeathCreationReceipt)return commitment;
 const progress=observedMergeProgress(commitment,evidence);
 return progress.minBoardSize==null?commitment:{...commitment,...progress};
}

function observedRefillBoard(state,minBoardSize){
 const board=state.board;
 if(!Number.isSafeInteger(minBoardSize)||minBoardSize<1||!Array.isArray(board)
   ||board.length!==state.boardSize||board.length<minBoardSize
   ||!Number.isSafeInteger(state.playerId)||!state.entities?.get)return null;
 const ids=board.map(row=>row.id??row.entityId);
 if(new Set(ids).size!==ids.length||board.some((row,i)=>{
   const e=state.entities.get(ids[i]);return !e||e.id!==ids[i]||e.cardId!==row.cardId
     ||e.tags?.CONTROLLER!==state.playerId||e.tags.ZONE!=='PLAY'||e.tags.CARDTYPE!=='MINION';
 }))return null;
 return {kind:'observed-owned-board-size',playerId:state.playerId,minBoardSize,
   boardSize:board.length,entityIds:ids};
}

// A completed replacement and an unexecuted purchase are different facts.
// Superseding this tail records no buy receipt and sends no action. All
// destructive-prefix receipts and the actual replacement remain mandatory.
function replacementReplan(c,state,{explicitResume=false}={}) {
  if(!c||c.ownerPid!==process.pid||!['active','cancelled'].includes(c.status)
    ||c.awaitingEffect||c.gameId!==state.gameId||c.turn!==state.turn
    ||!Number.isSafeInteger(c.strategyEpoch)||c.strategyEpoch!==state.strategyEpoch
    ||state.optionsReady!==true||state.choicePending===true
    ||!Number.isSafeInteger(c.minBoardSize)||c.minBoardSize<1
    ||!Number.isSafeInteger(state.playerId)||c.ownerPlayerId!==state.playerId)return null;
  const invalidation=c.controlInvalidation,manual=invalidation?.reason==='MANUAL_YIELD',
    explicit=explicitResume&&invalidation?.reason==='USER_DISABLED';
  if(c.status==='cancelled'&&!manual&&!explicit)return null;
  if(c.controlEpoch!==state.controlEpoch&&(!(manual||explicit)
    ||invalidation.controlEpoch!==state.controlEpoch))return null;
  if(invalidation&&!['MANUAL_YIELD','USER_DISABLED'].includes(invalidation.reason))return null;
  if(invalidation?.reason==='USER_DISABLED'&&!explicitResume)return null;
  const n=c.nextIndex,prefix=c.steps?.slice(0,n),tail=c.steps?.slice(n),receipts=c.confirmedSteps;
  if(!Number.isSafeInteger(n)||n<2||n>=c.steps?.length||prefix[0].kind!=='sell'
    ||!tail.length||tail.some(x=>x.kind!=='buy')||!Array.isArray(receipts)||receipts.length!==n
    ||receipts.some((r,i)=>r.result!=='ok'||r.effectStatus!=='confirmed'||r.receiptLevel!=='sendOption'
      ||!r.actionAttemptId||!sameStep({...prefix[i],optionIndex:null},r))
    ||new Set(receipts.map(x=>x.actionAttemptId)).size!==n)return null;
  const obligations=invalidation?.remainingObligations??c.remainingObligations??[];
  if(!Array.isArray(obligations)||obligations.some(x=>x!=='replace-sold-board-slot'))return null;
  const board=state.board,entities=state.entities;
  if(!Array.isArray(board)||!entities?.get||board.length!==state.boardSize
    ||board.length<c.minBoardSize)return null;
  const ownedMinion=(e,step)=>e?.id===step.entityId&&!!step.cardId&&e.cardId===step.cardId
    &&e.tags?.CONTROLLER===state.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION';
  if(prefix.filter(x=>x.kind==='sell').some(step=>{
    const e=entities.get(step.entityId);return !e||e.cardId!==step.cardId
      ||typeof e.tags?.ZONE!=='string'||!Number.isSafeInteger(e.tags.CONTROLLER)
      ||ownedMinion(e,step)||board.some(x=>(x.id??x.entityId)===step.entityId);
  }))return null;
  const replacement=prefix.filter(x=>x.kind==='play').findLast(step=>
    ownedMinion(entities.get(step.entityId),step)&&board.some(x=>(x.id??x.entityId)===step.entityId&&x.cardId===step.cardId));
  if(!replacement)return null;
  if(!manual&&!explicit&&(state.legal||[]).some(a=>_reqActions().matchesLegalAction({...tail[0],optionIndex:null},a)))return null;
  return {status:'replan',reason:manual||explicit?'manual-handoff-after-observed-replacement':'purchase-tail-no-longer-legal',
    confirmedPrefixLength:n,replacement:{entityId:replacement.entityId,cardId:replacement.cardId},
    boardSize:board.length,minBoardSize:c.minBoardSize,handSize:state.hand?.length??null,
    unexecutedSteps:structuredClone(tail)};
}

// Human takeover invalidates old intentions, not the ability to automate.
// Discard them once any actual sale debt is observed settled; never replay
// the old first action and never turn an unknown sale into a confirmed one.
function manualHandoffReplan(c,state,{explicitResume=false}={}) {
 const invalidation=c?.controlInvalidation;
 const unsentInterference=invalidation?.reason==='INPUT_INTERFERENCE'&&c.nextIndex===0
  &&!c.recoveryAttempt&&!(c.verifiedAttempts||[]).length;
 if(!c||c.ownerPid!==process.pid||c.status!=='cancelled'||c.awaitingEffect
   ||c.gameId!==state.gameId||c.strategyEpoch!==state.strategyEpoch||state.restored||state.logTruncated
   ||invalidation?.controlEpoch!==state.controlEpoch
   ||!(invalidation.reason==='MANUAL_YIELD'||explicitResume&&invalidation.reason==='USER_DISABLED'||unsentInterference)
   ||state.optionsReady!==true||state.choicePending||c.ownerPlayerId!==state.playerId
   ||!Number.isSafeInteger(c.minBoardSize)||c.minBoardSize<1)return null;
 const n=c.nextIndex,steps=c.steps,prefix=steps?.slice(0,n),receipts=c.confirmedSteps||[],board=state.board;
 if(!Number.isSafeInteger(n)||n<0||n>=steps?.length||steps[0]?.kind!=='sell'
   ||receipts.length!==n||receipts.some((r,i)=>!sameStep({...prefix[i],optionIndex:null},r)
     ||r.result!=='ok'||r.effectStatus!=='confirmed'||r.receiptLevel!=='sendOption'||!r.actionAttemptId)
   ||new Set(receipts.map(r=>r.actionAttemptId)).size!==n||!Array.isArray(board)
   ||board.length!==state.boardSize||!state.entities?.get)return null;
 const owned=step=>{const e=state.entities.get(step.entityId);return e?.cardId===step.cardId
   &&e.tags?.CONTROLLER===state.playerId&&e.tags.ZONE==='PLAY'&&e.tags.CARDTYPE==='MINION'
   &&board.some(x=>(x.id??x.entityId)===step.entityId&&x.cardId===step.cardId);};
 let replacement=null;
 const proof=c.settledReplacement,settled=proof?.gameId===c.gameId&&proof.ownerPid===c.ownerPid&&proof.playerId===state.playerId
   &&proof.confirmedPrefixLength===n&&proof.boardSize>=c.minBoardSize
   &&JSON.stringify(proof.receiptIds)===JSON.stringify(receipts.map(r=>r.actionAttemptId));
 if(n===0){if(!owned(steps[0]))return null;}
 else if(!settled){
   const sales=prefix.filter(x=>x.kind==='sell');
   if(!sales.length||sales.some(step=>{const e=state.entities.get(step.entityId);return !e||e.cardId!==step.cardId
     ||e.tags?.ZONE==null||owned(step)||board.some(x=>(x.id??x.entityId)===step.entityId);} ))return null;
   replacement=steps.filter(x=>x.kind==='play').find(owned);
   if(board.length<c.minBoardSize||!replacement&&!observedRefillBoard(state,c.minBoardSize))return null;
 }
 return {status:'replan',reason:unsentInterference?'input-interference-discard-unsent-intent':'manual-handoff-discard-stale-intent',confirmedPrefixLength:n,
   replacement:replacement?{entityId:replacement.entityId,cardId:replacement.cardId}:null,
   boardPostcondition:observedRefillBoard(state,c.minBoardSize),
   boardSize:board.length,minBoardSize:c.minBoardSize,handSize:state.hand?.length??null,
   unexecutedSteps:structuredClone(steps.slice(n)),discardedWithoutReplaying:true};
}

function resolveCommitment(commitment, state, legal = []) {
  if (!commitment) return { status: 'none' };
  if (commitment.status !== 'active') return { status: commitment.status,
    reasons: commitment.reasons || [] };
  if (commitment.gameId !== state.gameId || commitment.turn !== state.turn)
    return { status: 'invalidated', reasons: ['game-or-turn-changed'] };
  if (commitment.butcheringRefill && commitment.nextIndex > 0) {
    const replan = commitment.lastRollingReplan;
    if (replan?.status !== 'adopted' || replan.revision !== state.optionsSeq
      || replan.confirmedPrefixLength !== commitment.nextIndex)
      return { status: 'waiting', reasons: ['observed-refill-needs-current-plan'] };
  }
  const expected = commitment.steps[commitment.nextIndex];
  if(expected.observedRefillTemplate)return {status:'waiting',reasons:['observed-refill-needs-current-plan']};
  if (expected.kind === 'play' && Number.isInteger(expected.position)
    && Number.isInteger(state.boardSize)
    && (expected.position < 0 || expected.position > state.boardSize))
    return { status: 'blocked', reasons: ['planned-position-no-longer-valid'] };
  // Option indexes and the sell group's target indexes belong to one options
  // revision. Rebind the intended entity, then use only the fresh indexes.
  if(expected.forecastOnly&&expected.magneticExpected?.deploymentForecast){
    const live=legal.find(a=>a.kind==='play'&&a.entityId===expected.entityId&&a.cardId===expected.cardId),
      rebound=live&&require('./magnetic-merge').resolveDeploymentForecast(expected,state,live);
    return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['deployed-magnetic-current-binding-changed']};
  }
  if(expected.forecastOnly&&expected.beastChoiceExpected){
    const live=legal.find(a=>a.kind==='play'&&a.entityId===expected.entityId&&a.cardId===expected.cardId),
      rebound=live&&require('./beast-choice').resolveForecast(expected,state,live);
    return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['beast-choice-current-binding-changed']};
  }
  if(require('./deferred-gold-primary').PARENTS[expected.cardId]&&(expected.deferredSubOptionCardId||expected.forecastOnly)){
    const live=legal.find(a=>a.kind==='play'&&a.entityId===expected.entityId&&a.cardId===expected.cardId),
      rebound=live&&require('./deferred-gold-primary').resolveForecast(expected,state,live);
    return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['deferred-gold-current-binding-changed']};
  }
  const quilboar=require('./quilboar-cycle');
  if((quilboar.isQuilboarBody(expected.cardId)||quilboar.isShopChoiceSpell(expected.cardId))
    &&(expected.deferredSubOptionCardId||expected.forecastOnly)){
    const live=legal.find(a=>a.kind==='play'&&a.entityId===expected.entityId&&a.cardId===expected.cardId),
      rebound=live&&quilboar.resolveForecast(expected,state,live);
    return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:[expected.cardId==='BG31_890'
      ?'choose-one-discovery-current-binding-changed':'choose-one-body-current-binding-changed']};
  }
  const live = legal.find(action => _reqActions().matchesLegalAction(
    { ...expected, optionIndex: null, ...(expected.kind === 'sell' ? { targetIndex: null } : {}),
      subOptionPosition: null, subOptionCount: null }, action));
  if (!live) return { status: 'blocked', reasons: ['follow-through-not-currently-legal'] };
  if (expected.guideSpellExpected?.tribalRecipients && commitment.nextIndex > 0
    && commitment.nextIndex === commitment.steps.length - 1 && !commitment.optionalResourcePrefix) {
    const rebound = require('./tribal-primary-spells').rebindConfirmedTail(state, live, expected);
    return rebound ? { status: 'ready', nextAction: rebound }
      : { status: 'blocked', reasons: ['tribal-primary-current-binding-changed'] };
  }
  const nativeForecast=!!(expected.consumeActivationExpected||expected.tavernStealExpected||expected.sewerActivationExpected||expected.tavernActivationExpected||expected.bloodGemPayoutExpected||expected.knownSpellPayoutExpected);
  const fundedForecast=!!(expected.fundedActivationExpected||expected.demonBaitExpected);
  if(expected.forecastOnly&&(expected.randomRefreshReplayExpected||expected.spellDiscountReplayExpected||expected.copiedFormExpected||expected.upgradeDiscountExpected||nativeForecast||fundedForecast)){
    if(expected.randomRefreshReplayExpected){
      const rebound=require('./random-refresh-shop').resolveForecast(expected,state,live);
      return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['random-refresh-replay-current-binding-changed']};
    }
    if(expected.spellDiscountReplayExpected){
      const rebound=require('./hero-damage-discount').resolveForecast(expected,state,live);
      return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['spell-discount-replay-current-binding-changed']};
    }
    if(expected.copiedFormExpected){
      const rebound=_reqMinionCopy().resolveForecast(expected,state,live);
      return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['copied-form-current-binding-changed']};
    }
    if(expected.upgradeDiscountExpected){
      const rebound=require('./upgrade-refund').resolveForecast(expected,state,live);
      return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',reasons:['upgrade-discount-current-binding-changed']};
    }
    const rebound=(nativeForecast?require('./held-activation'):_reqFundedActivation()).resolveForecast(expected,state,live);
    return rebound?{status:'ready',nextAction:rebound}:{status:'blocked',
      reasons:[nativeForecast?'held-activation-current-binding-changed':'funded-growth-current-binding-changed']};}
  if (expected.kind === 'sell' && expected.targetIndex != null && expected.targetIndex !== live.targetIndex) {
    const entity = state.entities?.get(expected.entityId);
    if (!Number.isSafeInteger(expected.targetIndex) || expected.targetIndex < 0
      || !Number.isSafeInteger(live.targetIndex) || live.targetIndex < 0
      || !Number.isSafeInteger(live.optionIndex) || live.optionIndex < 0
      || !Number.isSafeInteger(state.playerId) || state.playerId <= 0
      || !entity || entity.id !== expected.entityId || !expected.cardId || entity.cardId !== expected.cardId
      || entity.tags?.CONTROLLER !== state.playerId || entity.tags.ZONE !== 'PLAY' || entity.tags.CARDTYPE !== 'MINION')
      return { status: 'blocked', reasons: ['sale-target-rebinding-unobserved'] };
  }
  const checked = validateTyraelActivation({ ...expected, cardId: expected.cardId || live.cardId }, state);
  if (!checked.ok) return { status: 'blocked', reasons: checked.reasons };
  const saleChecked=_reqBallerSaleEffect().validateBallerSaleAction(expected,state);
  if(!saleChecked.ok)return {status:'blocked',reasons:saleChecked.reasons};
  const resolvedSubIdx = expected.subOptionIndex ?? live.subOptionIndex;
  const resolvedSubCard = expected.subOptionCardId ?? live.subOptionCardId ?? null;
  const liveSubs = Array.isArray(live.subOptions) ? live.subOptions : null;
  const liveSubPos = liveSubs ? liveSubs.findIndex(s =>
    (resolvedSubCard && s?.cardId === resolvedSubCard) || (resolvedSubIdx != null && s?.index === resolvedSubIdx)) : -1;
  const filledSubIdx = resolvedSubIdx ?? (liveSubPos >= 0 && Number.isInteger(liveSubs[liveSubPos]?.index) ? liveSubs[liveSubPos].index : undefined);
  const metadata = growthActionMetadata(expected);
  if (expected.boardSpacePlayForecast) {
    if (live.cardId !== expected.cardId || live.forecastOnly || live.magneticOnly || liveSubs?.length
      || !Number.isInteger(live.optionIndex) || state.boardSize >= (state.boardMax ?? 7)) {
      return { status: 'blocked', reasons: ['board-space-play-current-binding-changed'] };
    }
    delete metadata.forecastOnly;
  }
  return { status: 'ready', nextAction: { ...live,
    ...metadata,
    ...(checked.activation ? { activation: checked.activation, activationExpected: checked.activationExpected } : {}),
    target: expected.target ?? live.target ?? null,
    position: expected.position ?? live.position,
    ...(filledSubIdx !== undefined ? { subOptionIndex: filledSubIdx } : {}),
    ...(resolvedSubCard ? { subOptionCardId: resolvedSubCard } : {}),
    ...(liveSubPos >= 0 ? { subOptionPosition: liveSubPos, subOptionCount: liveSubs.length } : {}),
    reason: `完成已确认方案 ${commitment.planId || ''}`.trim() } };
}

module.exports = { observeAcquisition, sameStep, startCommitment, advanceCommitment, resolveCommitment, growthActionMetadata, manualHandoffReplan,
  replacementReplan, tyraelParameters,tyraelCardMatches, tyraelTargetEligible, sameActivationParameters, sameActivationEntity, validateTyraelActivation };


const {randomUUID}=require('crypto');
function observedButcheringRefill(plan){
 const first=plan?.steps?.[0],expected=first?.butcheringExpected,root=plan?.admissibleForecast?.rootSource;
 if(plan?.observedRefillPolicy?.scope!=='observe-native-arrival-then-refill'
  ||root?.scope!=='current-butchering-owned-refill'||plan.steps?.length<2||first?.kind!=='play'
  ||expected?.schema!=='butchering-cast/v1'||first.entityId!==root.sourceEntityId||first.cardId!==root.sourceCardId
  ||first.target!==root.targetEntityId||first.target!==expected.targetEntityId
  ||expected.sourceEntityId!==first.entityId||expected.sourceCardId!==first.cardId
  ||!Number.isSafeInteger(expected.context?.playerId))return null;
 return {entityId:expected.targetEntityId,cardId:expected.targetCardId,playerId:expected.context.playerId};
}
function butcheringTargetDeparted(target,state){
 const entity=state.entities?.get(target.entityId);
 return entity?.cardId===target.cardId&&entity.tags?.CONTROLLER===target.playerId
  &&typeof entity.tags.ZONE==='string'&&entity.tags.ZONE!=='PLAY'
  &&!state.board?.some(row=>(row.id??row.entityId)===target.entityId);
}
function createCommitment(plan,snapshot){
 if(plan?.diagnosticOnly===true)throw new Error('diagnostic-only-plan');
 if(!plan?.completion?.closed||plan.completion.obligations?.length||!plan.steps?.length)return null;
 const steps=plan.steps.map(step=>{
   const check=validateTyraelActivation(step,snapshot,{prepare:true,bind:true});
   if(!check.ok)throw new Error(check.reasons.join(','));
   return {...step,...growthActionMetadata(step),...(check.activation?{activation:check.activation,activationExpected:check.activationExpected}:{})};
 });
 const legacy=steps.length>=2?startCommitment({...plan,steps},snapshot):{steps,nextIndex:0,planId:plan.planId,gameId:snapshot.gameId,turn:snapshot.turn};
 const butcheringRefill=observedButcheringRefill(plan);
 const remainingObligations=steps[0].kind==='sell'
  ?[_reqFundedActivation().coversSale(plan,steps[0].entityId)?'observe-paid-growth':'replace-sold-board-slot']
  :butcheringRefill?['replace-sold-board-slot']:[];
 return {...legacy,schemaVersion:'foundation-commitment/v1',commitmentId:randomUUID(),status:'pending',controlEpoch:snapshot.controlEpoch,strategyEpoch:snapshot.strategyEpoch,
 originalPlanId:plan.planId,remainingObligations,...(butcheringRefill?{butcheringRefill}:{}),reservedGold:plan.reservedGold??0,reservedSlots:plan.reservedSlots??0,minBoardSize:snapshot.boardSize??snapshot.board?.length??null,requiredEntities:plan.steps.slice(1).filter(x=>!x.observedRefillTemplate).map(x=>x.entityId).filter(x=>x!=null),verifiedAttempts:[],repairAttempted:false,reasonCodes:[]};
}
function reconcileCommitment(c,snapshot,receipt){
 if(!c)return {status:'none',commitment:null};
 if(c.status==='released')return {status:'released',commitment:c,reasonCodes:c.reasonCodes};
 const waitingGift=c.awaitingEffect?.kind==='darkGift'?c.awaitingEffect:null;
 const giftSettlement=(waitingGift||c.steps?.[c.nextIndex]?.kind==='darkGift')?require('./dark-gift-settlement'):null;
 const giftOutcome=!receipt&&waitingGift&&c.status==='waiting'
   ?giftSettlement.observeDarkGiftOutcome(c.steps?.[c.nextIndex],waitingGift.before,snapshot.darkGiftObservation):null;
 if(!receipt){const released=releaseOptionalTail(c,snapshot,sameStep,{outcome:giftOutcome});if(released)return released;}
 const cancel=snapshot.restored||snapshot.logTruncated||['gameId','turn','controlEpoch','strategyEpoch'].some(k=>c[k]!==snapshot[k]);
 if(cancel)return {status:'cancelled',commitment:{...c,status:'cancelled',remainingObligations:[],reasonCodes:['CONTEXT_CHANGED']},reasonCodes:['CONTEXT_CHANGED']};
 if(['cancelled','failed','completed'].includes(c.status))return {status:c.status,commitment:c,reasonCodes:c.reasonCodes};
 let next={...c};
 const expected=c.steps[c.nextIndex];
 if(require('./deferred-hero-power-settlement').isAction(expected)&&!expected.heroPowerScheduleExpected
   &&(receipt||c.awaitingEffect?.kind==='deferredHeroPower')){
   const settled=require('./deferred-hero-power-settlement').reconcile(c,snapshot,receipt);
   if(settled)return settled;
 }
  if (expected?.kind === 'darkGift') {
    if (receipt && !c.verifiedAttempts.includes(receipt.actionAttemptId)) {
      if (c.awaitingEffect && c.awaitingEffect.actionAttemptId !== receipt.actionAttemptId)
        return {status:'blocked',commitment:c,reasonCodes:['DARK_GIFT_ATTEMPT_CONFLICT']};
      const awaiting = c.awaitingEffect || giftSettlement.startAwaiting(expected,receipt);
      if (!awaiting||['gameId','turn','controlEpoch','strategyEpoch'].some(k=>awaiting.before.darkGift.context[k]!==c[k]))
        return {status:'blocked',commitment:c,reasonCodes:['DARK_GIFT_INPUT_UNCONFIRMED']};
      next={...c,status:'waiting',awaitingEffect:awaiting,reasonCodes:['DARK_GIFT_EFFECT_PENDING']};
    }
    if (next.awaitingEffect) {
      const awaiting=next.awaitingEffect;
      const outcome=giftOutcome??giftSettlement.observeDarkGiftOutcome(expected,awaiting.before,snapshot.darkGiftObservation);
      if (outcome.status!=='applied')
        return {status:'waiting',commitment:next,reasonCodes:['DARK_GIFT_EFFECT_PENDING']};
      const board=snapshot.board||[],lastPlay=c.steps.slice(0,c.nextIndex).filter(s=>s.kind==='play').at(-1);
      // The gift itself can consume friendly board bodies after the sale prefix paid its replacement.
      const replacementObserved=outcome.merge?.consumedBoardEntityIds.length
        ?mergeLeavesPaidReplacement(c,awaiting.before,board,outcome.merge,sameStep)
        :board.length>=c.minBoardSize&&lastPlay
          &&board.some(e=>(e.id??e.entityId)===lastPlay.entityId&&e.cardId===lastPlay.cardId);
      if(c.nextIndex!==c.steps.length-1||c.verifiedAttempts.length!==c.nextIndex
        ||new Set(c.verifiedAttempts).size!==c.nextIndex||c.verifiedAttempts.includes(awaiting.actionAttemptId)
        ||!Number.isSafeInteger(c.minBoardSize)
        ||board.length!==snapshot.boardSize||!replacementObserved
        ||c.remainingObligations.some(o=>o!=='replace-sold-board-slot'))
        return {status:'blocked',commitment:next,reasonCodes:['DARK_GIFT_REPLACEMENT_UNSETTLED']};
      const observation={type:'actionEffectSettled',kind:'darkGift',actionAttemptId:awaiting.actionAttemptId,
        decisionId:awaiting.decisionId,planId:c.planId,gameId:c.gameId,turn:c.turn,
        sourceEntityId:snapshot.darkGiftObservation.darkGift.source.id,
        choiceId:snapshot.darkGiftObservation.darkGift.offer.id,
        selectedEntityId:snapshot.darkGiftObservation.darkGift.reward.id,
        ...(outcome.merge?{merge:outcome.merge}:{}),
        effectStatus:'confirmed',originalEffectStatus:awaiting.receipt.effectStatus,actorConfidence:'unknown'};
      const {awaitingEffect,...rest}=next;
      return {status:'completed',commitment:{...rest,status:'completed',nextIndex:c.nextIndex+1,
        remainingObligations:[],reasonCodes:[],verifiedAttempts:[...c.verifiedAttempts,awaiting.actionAttemptId],
        lastVerifiedAttemptId:awaiting.actionAttemptId,completionEvidence:'observed-dark-gift-effect'},
        effectObservation:observation,reasonCodes:[]};
    }
  }
 // A verified replacement may already have reached its final freeze goal.
 // This is an observed postcondition, not a fabricated input/effect receipt.
 if(!receipt&&expected?.kind==='freeze'&&c.status==='active'
   &&snapshot.freezeShop?.turn===snapshot.turn
   &&freezeGoalObserved(snapshot.freezeShop,expected.desiredFrozen)){
   const board=snapshot.board||[],lastPlay=c.steps.slice(0,c.nextIndex).filter(s=>s.kind==='play').at(-1);
   const restored=c.nextIndex===c.steps.length-1&&c.nextIndex>0&&new Set(c.verifiedAttempts).size>=c.nextIndex
     &&c.remainingObligations.every(o=>o==='replace-sold-board-slot')
     &&(!c.remainingObligations.length||Number.isSafeInteger(c.minBoardSize)
     &&board.length===(snapshot.boardSize??board.length)&&board.length>=c.minBoardSize
     &&lastPlay&&board.some(e=>(e.id??e.entityId)===lastPlay.entityId&&(!lastPlay.cardId||e.cardId===lastPlay.cardId)));
   if(restored)return {status:'completed',commitment:{...c,status:'completed',nextIndex:c.steps.length,remainingObligations:[],completionEvidence:'observed-freeze-postcondition'},reasonCodes:[]};
   // The desired shop is already observed. A failed replacement proof must
   // block, not fall through to a second toggle that undoes that goal.
   return {status:'blocked',commitment:c,reasonCodes:['FREEZE_POSTCONDITION_UNSETTLED']};
 }
 if(receipt&&!c.verifiedAttempts.includes(receipt.actionAttemptId)){
   if(!receipt.actionAttemptId||receipt.result!=='ok'||receipt.effectStatus!=='confirmed'){
     const freezeUnconfirmed=expected?.kind==='freeze';
     return {status:'waiting',commitment:freezeUnconfirmed?{...c,status:'waiting',reasonCodes:['FREEZE_EFFECT_UNCONFIRMED']}:c,reasonCodes:[freezeUnconfirmed?'FREEZE_EFFECT_UNCONFIRMED':'EFFECT_UNCONFIRMED']};
   }
   if(expected.ballerSaleExpected&&!_reqBallerSaleEffect().ballerReceiptMatches(receipt,expected.ballerSaleExpected))
    return {status:'waiting',commitment:c,reasonCodes:['BALLER_STAT_RECEIPT_UNCONFIRMED']};
   if(!sameStep({...expected,optionIndex:null},receipt))return {status:'failed',commitment:{...c,status:'failed',reasonCodes:['EFFECT_MISMATCH']},reasonCodes:['EFFECT_MISMATCH']};
   const board=snapshot.board||[];
   if(expected.kind==='sell'&&board.some(e=>(e.id??e.entityId)===expected.entityId))return {status:'waiting',commitment:c,reasonCodes:['STATE_UNSTABLE']};
   if(c.butcheringRefill&&c.nextIndex===0
     &&(receipt.receiptLevel!=='sendOption'||!receipt.butcheringReceipt?.targetDeathConfirmed
       ||receipt.butcheringReceipt.targetEntityId!==c.butcheringRefill.entityId
       ||!butcheringTargetDeparted(c.butcheringRefill,snapshot)))
    return {status:'waiting',commitment:c,reasonCodes:['BUTCHERING_TARGET_DEATH_UNCONFIRMED']};
   next={...c,...observedMergeProgress(c,receipt),...require('./deferred-hero-power-settlement').prefixRecord(c,expected,receipt),status:'active',nextIndex:c.nextIndex+1,verifiedAttempts:[...c.verifiedAttempts,receipt.actionAttemptId],lastVerifiedAttemptId:receipt.actionAttemptId,
     confirmedSteps:[...(c.confirmedSteps||[]),confirmedStep(receipt)]};
   const cashoutPrefix=finishPaidGrowthPrefix(c,next,snapshot);
   if(cashoutPrefix)return {status:'completed',commitment:cashoutPrefix,reasonCodes:[]};
   if(c.steps[0]?.kind==='sell'&&board.length===snapshot.boardSize&&board.length>=next.minBoardSize
     &&next.confirmedSteps.every(r=>r.result==='ok'&&r.effectStatus==='confirmed'&&r.receiptLevel==='sendOption')
     &&next.steps.slice(0,next.nextIndex).some(step=>step.kind==='play'&&board.some(e=>(e.id??e.entityId)===step.entityId&&e.cardId===step.cardId))
     &&!next.steps.slice(0,next.nextIndex).some(step=>step.kind==='sell'&&board.some(e=>(e.id??e.entityId)===step.entityId))){
     next.settledReplacement={gameId:c.gameId,ownerPid:c.ownerPid,playerId:snapshot.playerId,
       confirmedPrefixLength:next.nextIndex,boardSize:board.length,minBoardSize:next.minBoardSize,
       receiptIds:next.confirmedSteps.map(r=>r.actionAttemptId)};
   }
   const tail=next.steps.slice(next.nextIndex),reward=tail[0];
   // The sale debt ends at an observed replacement. A terminal random hand
   // reward has no consumer in this plan; choose it afresh as an independent
   // action, with its own receipt, instead of retaining a destructive lock.
   if(next.settledReplacement?.confirmedPrefixLength===next.nextIndex&&expected.kind==='play'
     &&next.remainingObligations.every(o=>o==='replace-sold-board-slot')
     &&tail.length===1&&reward.kind==='heroPower'&&(reward.target==null||reward.target===0)
     &&!reward.targets?.length&&!reward.subOptions?.length
     &&require('../data/effects').effectProfile(reward.cardId)?.effect?.kind==='generate-random-tavern-spell'){
     const prefix=next.steps.slice(0,next.nextIndex);
     return {status:'completed',commitment:{...next,status:'completed',steps:prefix,
       originalPlannedSteps:next.steps,detachedOptionalSteps:structuredClone(tail),remainingObligations:[],
       requiredEntities:prefix.slice(1).map(step=>step.entityId).filter(id=>id!=null),
       completionEvidence:'observed-replacement-before-independent-hand-reward'},reasonCodes:[]};
   }
   if(next.nextIndex===next.steps.length){if(next.remainingObligations.length&&(snapshot.boardSize??board.length)<next.minBoardSize){
     const settled=_reqFundedActivation().settledCommitment(c,next,snapshot);
     if(!settled)return {status:'failed',commitment:{...next,status:'failed'},reasonCodes:['UNSETTLED_OBLIGATION']};
     next.settledPaidGrowth=settled;
    }next.status='completed';next.remainingObligations=[];return {status:'completed',commitment:next,reasonCodes:[]};}
 }
 if(next.status==='pending')return {status:'waiting',commitment:next,reasonCodes:['EFFECT_UNCONFIRMED']};
 if(snapshot.gold<next.reservedGold)return {status:'blocked',commitment:next,reasonCodes:['INSUFFICIENT_GOLD_PREFIX']};
 const resolved=resolveCommitment({...next,schemaVersion:null,status:'active'},snapshot,snapshot.legal||[]);
 return {...resolved,commitment:next,nextObligation:next.remainingObligations[0]??null,reasonCodes:resolved.reasons||[]};
}
function repairCommitment(c,snapshot,budget){
 if(c.awaitingEffect?.kind==='deferredHeroPower')return {status:'waiting',commitment:c,plan:null,reasonCodes:['DEFERRED_HP_SCHEDULE_PENDING']};
 if(c.awaitingEffect?.kind==='darkGift')return {status:'waiting',commitment:c,plan:null,reasonCodes:['DARK_GIFT_EFFECT_PENDING']};
 if(c.repairAttempted)return {status:'failed',commitment:c,plan:null,reasonCodes:['REPAIR_ALREADY_ATTEMPTED']};
 const next={...c,repairAttempted:true};
 if(!Number.isFinite(budget.remainingMs)||!Number.isFinite(budget.deadline))return {status:'failed',plan:null,commitment:{...next,status:'failed'},reasonCodes:['TIME_INSUFFICIENT']};
 for(const plan of budget.plans||[]){if(budget.now()>=budget.deadline)break;
 if(plan.diagnosticOnly===true)continue;
 if(!plan.completion?.closed||plan.completion.obligations?.length||!Number.isFinite(plan.estimatedDurationMs)||plan.estimatedDurationMs+600>budget.remainingMs||plan.steps?.[0]?.kind==='sell')continue;
 if(c.remainingObligations.length&&!(plan.resourceOutcome?.boardSize>=c.minBoardSize))continue;
 const first=plan.steps?.[0];if(!(snapshot.legal||[]).some(a=>_reqActions().matchesLegalAction({...first,optionIndex:null},a)))continue;
 const checks=plan.steps.map(step=>validateTyraelActivation(step,snapshot,{prepare:true,bind:true}));
 if(checks.some(check=>!check.ok))continue;
 const steps=plan.steps.map((step,i)=>({...step,...growthActionMetadata(step),...(checks[i].activation
   ?{activation:checks[i].activation,activationExpected:checks[i].activationExpected}:{})}));
 return {status:'repaired',plan,commitment:{...next,status:'active',steps,nextIndex:0},reasonCodes:[]};
 }
 return {status:'failed',plan:null,commitment:{...next,status:'failed',reasonCodes:['UNSETTLED_OBLIGATION']},reasonCodes:['UNSETTLED_OBLIGATION']};
}
Object.assign(module.exports,{createCommitment,reconcileCommitment,repairCommitment,observedButcheringRefill});

// Replanning may change only an unexecuted tail. Confirmed physical receipts,
// ownership and the original minimum board remain attached to the same intent.
function rollingReplanContext(c,state){
 if(!c||c.schemaVersion!=='foundation-commitment/v1'||c.status!=='active'
   ||c.ownerPid!==process.pid||c.awaitingEffect||c.optionalResourcePrefix||c.controlInvalidation
   ||state.restored||state.logTruncated||state.choicePending||state.optionsReady!==true
   ||['gameId','turn','controlEpoch','strategyEpoch'].some(k=>c[k]!==state[k])
   ||!Number.isSafeInteger(state.playerId)||c.ownerPlayerId!==state.playerId
   ||!Number.isSafeInteger(c.minBoardSize)||c.minBoardSize<1
   ||!Array.isArray(c.remainingObligations)||c.remainingObligations.length!==1
   ||c.remainingObligations[0]!=='replace-sold-board-slot')return null;
 const n=c.nextIndex,prefix=c.steps?.slice(0,n),receipts=c.confirmedSteps,board=state.board;
 if(!Number.isSafeInteger(n)||n<1||n>=c.steps?.length||(prefix[0].kind!=='sell'&&!c.butcheringRefill)
   ||!Array.isArray(receipts)||receipts.length!==n||receipts.some((r,i)=>
     r.result!=='ok'||r.effectStatus!=='confirmed'||r.receiptLevel!=='sendOption'
     ||!r.actionAttemptId||!sameStep({...prefix[i],optionIndex:null},r))
   ||new Set(receipts.map(r=>r.actionAttemptId)).size!==n
   ||!Array.isArray(board)||board.length!==state.boardSize||!state.entities?.get)return null;
 if(c.butcheringRefill){
   const first=prefix[0],revision=first.basedOnRevision;
   if(c.butcheringRefill.playerId!==state.playerId||first.target!==c.butcheringRefill.entityId
     ||!Number.isSafeInteger(state.optionsSeq)||Number.isSafeInteger(revision)&&state.optionsSeq<=revision
     ||!butcheringTargetDeparted(c.butcheringRefill,state))return null;
 }
 // A receipt alone does not establish that the sold source has left play.
 for(const sale of prefix.filter(a=>a.kind==='sell')){
   const e=state.entities.get(sale.entityId);
   if(!e||e.cardId!==sale.cardId||typeof e.tags?.ZONE!=='string'
     ||!Number.isSafeInteger(e.tags.CONTROLLER)||e.tags.ZONE==='PLAY'
     ||board.some(x=>(x.id??x.entityId)===sale.entityId))return null;
 }
 const boardPostcondition=observedRefillBoard(state,c.minBoardSize),settled=!!boardPostcondition;
 const current=[...board,...(state.hand||[])].map(row=>{
   const e=state.entities.get(row.id??row.entityId);
   return e?[e.id,e.cardId,e.tags]:[row.id??row.entityId,row.cardId,null];
 });
 const key=require('node:crypto').createHash('sha256').update(JSON.stringify([
   receipts.at(-1).actionAttemptId,state.optionsSeq,state.gold,state.timerKnown??null,state.refillUrgency??null,current])).digest('hex');
 return {key,settled,boardPostcondition,gameId:c.gameId,turn:c.turn,ownerPlayerId:c.ownerPlayerId,
   refillUrgency:state.refillUrgency,
   sourceCommitmentId:c.commitmentId,minimumBoardSize:c.minBoardSize,
   steps:structuredClone(c.steps.slice(n)),confirmedPrefixLength:n};
}
function adoptRollingPlan(c,state,plan,context=rollingReplanContext(c,state)){
 if(!context||context.settled||plan?.diagnosticOnly||plan?.completion?.closed!==true
   ||plan.completion.obligations?.length||!plan.steps?.length
   ||plan.requiredBoardSize!==c.minBoardSize||plan.resourceOutcome?.boardSize<c.minBoardSize
   ||plan.stateRevision!==state.optionsSeq)return null;
 // Prevent chained board dismantling when already under minimumBoardSize:
 // once >=2 slots short, or whenever a held minion can already fill the slot
 // or the previous commitment tail next step is a play, never adopt another sell-first tail.
 const curBoard=state.boardSize??state.board?.length??0;
 if(curBoard<c.minBoardSize&&plan.steps[0]?.kind==='sell'){
  const hasLegalHeldPlay=(state.hand||[]).some(h=>{
   const hid=h.id??h.entityId,e=state.entities?.get?.(hid)??h;
   return (e?.tags?.CARDTYPE==='MINION'||h.cardType==='MINION')&&!h.projectionOnly&&!e?.projectionOnly
    &&(state.legal||[]).some(a=>a.kind==='play'&&a.entityId===hid);
  });
  if(curBoard<=c.minBoardSize-2||hasLegalHeldPlay||c.steps?.[c.nextIndex]?.kind==='play')return null;
 }
 const checked=require('./turn-plan-contract').validatePlan({plan:{...plan,firstAction:plan.steps[0]},
   snapshot:{...state,stateRevision:state.optionsSeq,requiredBoardSize:c.minBoardSize,
     recruitTimeAssumed:state.timerKnown===false,commitmentAvailable:true},
   remainingMs:state.remainingMs,legal:state.legal});
 if(!checked.ok)return null;
 const tail=plan.steps.map(step=>({...step,...growthActionMetadata(step)}));
 return {...c,steps:[...c.steps.slice(0,c.nextIndex),...tail],
   requiredEntities:tail.map(a=>a.entityId).filter(id=>id!=null),
   lastRollingReplan:{key:context.key,status:'adopted',revision:state.optionsSeq,
     confirmedPrefixLength:c.nextIndex,plannedBoardSize:plan.resourceOutcome.boardSize},
   rollingPlanProof:{foundationProof:structuredClone(plan.foundationProof),
     resourceOutcome:structuredClone(plan.resourceOutcome),requiredBoardSize:c.minBoardSize},
   reasonCodes:[]};
}
function adoptPartialHandRefill(c,state,context=rollingReplanContext(c,state)){
 if(!context||context.settled||c.randomDiscoveryReplan||c.butcheringRefill)return null;
 const curBoard=state.boardSize??state.board?.length??0;
 if(!Number.isSafeInteger(c.minBoardSize)||curBoard>=c.minBoardSize)return null;
 const best=(state.hand||[]).map(h=>{
  const hid=h.id??h.entityId,e=state.entities?.get?.(hid)??h;
  if(!e||e.id!==hid||e.cardId!==h.cardId||h.projectionOnly||e.projectionOnly
    ||e.tags?.CONTROLLER!==state.playerId||e.tags.ZONE!=='HAND'||e.tags.CARDTYPE!=='MINION')return null;
  const live=(state.legal||[]).find(a=>a.kind==='play'&&a.entityId===hid
    &&(!a.cardId||a.cardId===e.cardId)&&!a.sacrificesFriendly&&!a.magneticOnly
    &&!(a.targets?.length)&&!(a.subOptions?.length));
  if(!live)return null;
  const atk=Number(e.tags?.ATK??h.attack??0)||0,hp=Number(e.tags?.HEALTH??h.health??0)||0,
    dmg=Number(e.tags?.DAMAGE??h.damage??0)||0;
  return {action:live,stats:atk+Math.max(0,hp-dmg)};
 }).filter(Boolean).sort((a,b)=>b.stats-a.stats)[0];
 if(!best)return null;
 const action={...best.action,reason:'兜底补场：优先将可用手牌随从拍上空位'};
 const tail=[action,...c.steps.slice(c.nextIndex)];
 return {...c,steps:[...c.steps.slice(0,c.nextIndex),...tail],
   requiredEntities:tail.map(a=>a.entityId).filter(id=>id!=null),
   lastRollingReplan:{key:context.key,status:'adopted',scope:'partial-hand-refill-fallback',
     revision:state.optionsSeq,confirmedPrefixLength:c.nextIndex,plannedBoardSize:curBoard+1},
   reasonCodes:[]};
}
Object.assign(module.exports,{rollingReplanContext,adoptRollingPlan,adoptPartialHandRefill});

function adoptRollingResourcePrefix(c,state,plan,context=rollingReplanContext(c,state)){
 if(!context||context.settled||!require('./resource-closure').validateResourcePrefix(plan,{
   ...state,stateRevision:state.optionsSeq,requiredBoardSize:c.minBoardSize}))return null;
 const action={...plan.steps[0],...growthActionMetadata(plan.steps[0])};
 return {...c,steps:[...c.steps.slice(0,c.nextIndex),action,...c.steps.slice(c.nextIndex)],
   requiredEntities:[action,...c.steps.slice(c.nextIndex)].map(a=>a.entityId).filter(id=>id!=null),
   lastRollingReplan:{key:context.key,status:'adopted',scope:plan.scope,revision:state.optionsSeq,
     confirmedPrefixLength:c.nextIndex,plannedBoardSize:plan.resourceOutcome.boardSize},
   rollingPlanProof:{scope:plan.scope,foundationProof:structuredClone(plan.foundationProof),
     resourceOutcome:structuredClone(plan.resourceOutcome),requiredBoardSize:c.minBoardSize,
     localCompletion:structuredClone(plan.localCompletion),completion:structuredClone(plan.completion)},
   reasonCodes:[]};
}
Object.assign(module.exports,{adoptRollingResourcePrefix});
function captureFreezeShop(state) {
  const controller = state?.botPlayer?.()?.playerId;
  if (!Number.isSafeInteger(controller) || controller <= 0 || !state?.entities?.values
    || !Number.isSafeInteger(state.turn)) return null;
  const tavern = [...state.entities.values()].filter(e => e.tags?.CONTROLLER === controller && e.tags.ZONE === 'PLAY');
  const explicitPlaceholder = e => e.invalidEntityPlaceholder === true && e.cardId === ''
    && Object.keys(e.tags).every(k => ['ZONE', 'CONTROLLER', 'ENTITY_ID'].includes(k));
  if (tavern.some(e => (typeof e.tags.CARDTYPE !== 'string' || !e.tags.CARDTYPE) && !explicitPlaceholder(e))) return null;
  const cards = tavern.filter(e => e.tags?.CONTROLLER === controller
    && e.tags.ZONE === 'PLAY' && ['MINION', 'BATTLEGROUND_SPELL'].includes(e.tags.CARDTYPE))
    .map(e => ({ id: e.id, cardId: e.cardId,
      frozen: e.tags.FROZEN === 0 || e.tags.FROZEN === 1 ? e.tags.FROZEN : null }))
    .sort((a, b) => a.id - b.id);
  return { turn: state.turn, controller, cards };
}
function validFrozenShop(observation) {
  return !!observation && Number.isSafeInteger(observation.turn)
    && Number.isSafeInteger(observation.controller) && observation.controller > 0
    && Array.isArray(observation.cards) && observation.cards.length > 0
    && new Set(observation.cards.map(e => e.id)).size === observation.cards.length
    && observation.cards.every(e => Number.isSafeInteger(e.id) && e.id > 0
      && typeof e.cardId === 'string' && e.cardId.length > 0
      && [0, 1, null].includes(e.frozen));
}
function freezeGoalObserved(observation, desiredFrozen) {
  if (typeof desiredFrozen !== 'boolean' || !validFrozenShop(observation)) return false;
  return observation.cards.every(e => e.frozen === Number(desiredFrozen));
}
function currentFreezeExpectation(action,state) {
  const context=require('./spell-runtime-context').observedStamp(state);
  const button=state.entities.get(action.entityId),shop=captureFreezeShop(state);
  if(!context||typeof action.desiredFrozen!=='boolean'||!validFrozenShop(shop)
    ||action.cardId!=='TB_BaconShopLockAll_Button'||button?.cardId!==action.cardId
    ||button.tags.CARDTYPE!=='GAME_MODE_BUTTON'||button.tags.CONTROLLER!==context.playerId||button.tags.ZONE!=='PLAY'
    ||freezeGoalObserved(shop,true)===action.desiredFrozen)return null;
  return {context,shop};
}
function bindFreeze(action,state) {
  return {...action,freezeButtonExpected:currentFreezeExpectation(action,state)};
}
function validateFreeze(action,state) {
  const current=currentFreezeExpectation(action,state);
  return !!current&&require('node:util').isDeepStrictEqual(current,action.freezeButtonExpected);
}
function verifyFreezeEffect(action, before, after) {
  const a = before?.freezeShop, b = after?.freezeShop;
  const button = before?.entity, nextButton = after?.entity;
  const expected=action?.freezeButtonExpected;
  if(expected&&(!require('node:util').isDeepStrictEqual(expected.shop,a)
    ||!require('./spell-runtime-context').receiptMatches(expected.context,before,after,{required:true})))return 'unobserved';
  if (action?.kind !== 'freeze' || typeof action.desiredFrozen !== 'boolean'
    || action.cardId !== 'TB_BaconShopLockAll_Button'
    || button?.id !== action.entityId || button.cardId !== action.cardId
    || button.cardType !== 'GAME_MODE_BUTTON' || button.zone !== 'PLAY'
    || !Number.isSafeInteger(button.controller) || button.controller <= 0
    || !nextButton || ['id','cardId','cardType','controller','zone'].some(k => nextButton[k] !== button[k])
    || !validFrozenShop(a) || !validFrozenShop(b) || a.turn !== b.turn || a.controller !== b.controller
    || a.controller === button.controller
    || a.cards.length !== b.cards.length) return 'unobserved';
  const old = new Map(a.cards.map(e => [e.id, e]));
  if (!b.cards.every(e => old.get(e.id)?.cardId === e.cardId)
    || !freezeGoalObserved(b, action.desiredFrozen)) return 'unobserved';
  return b.cards.some(e => old.get(e.id).frozen !== e.frozen) ? 'confirmed' : 'unobserved';
}
function observedGiftReplacementPrefix(c,before,sameStepFn){
  const prefix=c.confirmedSteps||[],ids=c.verifiedAttempts||[];
  const steps=c.steps.slice(0,c.nextIndex);
  const soldSteps=steps.filter(x=>x.kind==='sell'),play=steps.filter(x=>x.kind==='play').at(-1);
  const oldBoard=before.boardMinions;
  if(!play||!Array.isArray(oldBoard)||!Number.isSafeInteger(c.minBoardSize)||oldBoard.length<c.minBoardSize
    ||!oldBoard.some(e=>e.id===play.entityId&&e.cardId===play.cardId)
    ||soldSteps.some(sold=>oldBoard.some(e=>e.id===sold.entityId))
    ||prefix.length!==c.nextIndex||ids.length!==c.nextIndex||new Set(ids).size!==ids.length
    ||prefix.some((r,i)=>!sameStepFn({...steps[i],optionIndex:null},r)||r.actionAttemptId!==ids[i]
      ||r.result!=='ok'||r.effectStatus!=='confirmed'||r.receiptLevel!=='sendOption'))return null;
  return {oldBoard,play,soldSteps};
}
function mergeLeavesPaidReplacement(c,before,board,merge,sameStepFn){
  const prefix=observedGiftReplacementPrefix(c,before,sameStepFn);
  if(!prefix)return false;
  const consumed=new Set(merge.consumedBoardEntityIds);
  const surviving=prefix.oldBoard.filter(e=>!consumed.has(e.id));
  return surviving.length===prefix.oldBoard.length-consumed.size&&board.length===surviving.length
    &&surviving.every(old=>board.some(e=>(e.id??e.entityId)===old.id&&e.cardId===old.cardId));
}
const giftSettlement = require('./dark-gift-settlement');
function releaseOptionalTail(c,s,sameStepFn,{explicitResume=false,outcome=null}={}){
  const w=c?.awaitingEffect,a=c?.steps?.[c.nextIndex],before=w?.before,ctx=before?.darkGift?.context;
  if(w?.kind!=='darkGift'||a?.kind!=='darkGift'||c.nextIndex!==c.steps.length-1
    ||!['waiting','cancelled'].includes(c.status)||!Number.isSafeInteger(c.ownerPid)||c.ownerPid!==s.ownerPid
    ||s.restored||s.logTruncated||s.gameId!==c.gameId||s.strategyEpoch!==c.strategyEpoch
    ||s.phase!=='recruit'||s.turn%2!==1||s.optionsReady!==true||s.choicePending!==false
    ||!ctx||ctx.gameId!==c.gameId||ctx.turn!==c.turn||ctx.controlEpoch!==c.controlEpoch
    ||ctx.strategyEpoch!==c.strategyEpoch||ctx.playerId!==s.playerId
    ||ctx.restored||ctx.logTruncated||!sameStepFn({...a,optionIndex:null},w.action)
    ||w.receipt?.result!=='ok'||w.receipt.receiptLevel!=='sendOption'||!w.actionAttemptId
    ||c.steps[0]?.kind!=='sell'||c.steps.slice(1,c.nextIndex).some(x=>!['sell','buy','play','activate'].includes(x.kind)))return null;
  const prefix=observedGiftReplacementPrefix(c,before,sameStepFn);
  const owed=c.controlInvalidation?.remainingObligations??c.remainingObligations;
  if(!prefix||c.verifiedAttempts.includes(w.actionAttemptId)
    ||!Array.isArray(owed)||owed.some(x=>x!=='replace-sold-board-slot'))return null;
  const {play,soldSteps}=prefix,board=s.board||[],entity=s.entities?.get(play.entityId);
  const matches=(b,step)=>b.some(e=>(e.id??e.entityId)===step.entityId&&e.cardId===step.cardId);
  const manual=c.status==='cancelled'&&(c.controlInvalidation?.reason==='MANUAL_YIELD'
    ||explicitResume&&c.controlInvalidation?.reason==='USER_DISABLED')
    &&c.controlInvalidation.controlEpoch===s.controlEpoch&&s.turn>=c.turn;
  if(board.length!==s.boardSize)return null;
  if(!manual&&(board.length<c.minBoardSize||!matches(board,play)||soldSteps.some(sold=>board.some(e=>(e.id??e.entityId)===sold.entityId))
    ||entity?.cardId!==play.cardId||entity.tags?.CONTROLLER!==s.playerId||entity.tags.ZONE!=='PLAY'))return null;
  const sameContext=s.turn===c.turn&&s.controlEpoch===c.controlEpoch&&c.status==='waiting';
  if(sameContext){
    outcome??=giftSettlement.observeDarkGiftOutcome(a,before,s.darkGiftObservation);
    if(outcome.status==='applied')return null;
  }
  const exactDelivery=sameContext&&outcome.status==='delivered';
  const ownedReward=sameContext&&giftSettlement.observeDarkGiftRewardOwned(a,before,s.darkGiftObservation);
  const delivered=exactDelivery||ownedReward;
  const laterRecruit=c.status==='waiting'&&s.turn>c.turn&&s.controlEpoch===c.controlEpoch
    &&s.darkGiftObservation?.darkGift?.taskProof?.readiness?.ready===true;
  if(!(ownedReward||exactDelivery&&!giftSettlement.supportsApplication(s.darkGiftObservation.darkGift.gift.cardId))&&!laterRecruit&&!manual)return null;
  const reason=laterRecruit?'FRESH_RECRUIT_OPTIONAL_GIFT_TAIL_RETIRED':ownedReward?'GIFT_REWARD_OWNED_APPLICATION_UNOBSERVED_REPLAN':delivered?'UNSUPPORTED_GIFT_DELIVERED_REPLAN':c.controlInvalidation.reason==='USER_DISABLED'
    ?'EXPLICIT_RESUME_OPTIONAL_TAIL_ABANDONED':'MANUAL_YIELD_OPTIONAL_TAIL_ABANDONED';
  return {status:'released',reasonCodes:[reason],commitment:{...c,status:'released',remainingObligations:[],reasonCodes:[reason]},
    effectObservation:{type:'planCommitment',status:'released',planId:c.planId,commitmentId:c.commitmentId,
      gameId:c.gameId,turn:c.turn,actionAttemptId:w.actionAttemptId,decisionId:w.decisionId,
      effectStatus:w.receipt.effectStatus,deliveryStatus:delivered?'observed':'unobserved',
      ...(ownedReward?{applicationStatus:'unobserved',originalReceiptPreserved:true}:{}),
      reasons:[reason],confirmedPrefixLength:c.nextIndex,remainingObligations:[],
      awaitingEffect:structuredClone(w),actorConfidence:'unknown'}};
}
Object.assign(module.exports,{
  freezeState:{captureFreezeShop,freezeGoalObserved,bindFreeze,validateFreeze,verifyFreezeEffect},
  darkGiftTail:{releaseOptionalTail,mergeLeavesPaidReplacement},
});

function bindRecruitActionReceipts(state, candidate, action, { cards, spendTrinket, playedCardGrowth, battlecryHistory } = {}) {
  let bound = require('./spend-trinket-model').bindSpendTrinketAction(
    state, { ...candidate, action }, { cards, enabled: spendTrinket },
  );
  bound = require('./played-card-growth-model').bindPlayedCardGrowthAction(
    state, { ...candidate, action: bound }, { cards, enabled: playedCardGrowth },
  );
  bound = require('./battlecry-history-model').bindBattlecryHistoryAction(
    state, { ...candidate, action: bound }, { cards, enabled: battlecryHistory },
  );
  if (candidate.addBoard && bound.kind === 'play') {
    const quality = require('./board-entry').qualityAuraEntryExpected(state, bound, id => cards?.getCard?.(id, false));
    if (quality) bound = { ...bound, qualityAuraEntryExpected: quality };
  }
  return bound;
}

module.exports.bindRecruitActionReceipts = bindRecruitActionReceipts;
