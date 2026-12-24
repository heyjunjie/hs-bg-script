package org.bgadvisor.session

import club.xiaojiawei.hs.api.CardTypeEnum
import club.xiaojiawei.hs.api.EntitySnapshot
import club.xiaojiawei.hs.api.GameAction
import club.xiaojiawei.hs.sdk.Decision
import club.xiaojiawei.hs.sdk.DecisionContext
import club.xiaojiawei.hs.sdk.PluginLog
import org.bgadvisor.session.internal.strategy.battlegrounds.BgEngineProcessClient
import org.bgadvisor.session.internal.strategy.battlegrounds.buyPrice
import java.time.Duration
import java.time.Instant

/** 只比较普通招募动作，保留本地策略的指向、技能、三连与特殊商店处理。 */
internal class RecruitPlanner(private val client: BgEngineProcessClient, private val log: PluginLog) {
    private data class Key(val kind: String, val entityId: Int, val position: Int? = null)

    private fun key(context: DecisionContext, action: GameAction): Key? {
        fun minion(id: Int) = context.entity(id)?.let {
            it.cardType == CardTypeEnum.MINION && !it.booleanTag("BACON_COSTS_HEALTH_TO_BUY")
        } == true
        return when (action) {
            is GameAction.Buy -> if (minion(action.entityId)) Key("buy", action.entityId) else null
            is GameAction.Sell -> if (minion(action.entityId)) Key("sell", action.entityId) else null
            is GameAction.PlayCard -> if (action.targetEntityIds.isEmpty() && action.choiceEntityId == null &&
                action.magneticTargetEntityId == null && minion(action.entityId)
            ) Key("play", action.entityId, action.position) else null
            is GameAction.UpgradeTavern -> Key("techUp", action.entityId)
            else -> null
        }
    }

    private fun row(entity: EntitySnapshot, canPlay: Boolean, canSell: Boolean = false) = mapOf(
        "entityId" to entity.id, "cardId" to entity.cardId, "cardType" to entity.cardType.name,
        "attack" to entity.attack, "health" to entity.health, "cost" to buyPrice(entity),
        "playable" to canPlay, "sellable" to canSell,
        "keywords" to listOf("TAUNT", "DIVINE_SHIELD", "WINDFURY", "REBORN", "VENOMOUS", "POISONOUS")
            .filter(entity::booleanTag),
    )

    fun choose(context: DecisionContext, available: List<GameAction>, base: Decision): Decision {
        val preferred = (base as? Decision.Action)?.action ?: return base
        val initial = key(context, preferred) ?: return base
        val view = context.battlegrounds
        val hero = view.hero ?: return base
        if (hero.health <= 0 || view.tavernTier !in 1..6 || view.isTimewarpInProgress) return base
        val owned = view.hand + view.minions
        fun ordinaryBuy(id: Int): Boolean {
            val item = context.entity(id) ?: return false
            return owned.count { it.cardId == item.cardId } < 2
        }
        if (initial.kind == "buy" && !ordinaryBuy(initial.entityId)) return base
        val options = linkedMapOf<Key, GameAction>()
        for (action in available) {
            val key = key(context, action) ?: continue
            // 不根据可见身材另行出售阵容组件，也不替代指定目标或抉择。
            if (key.kind == "sell" && action != preferred) continue
            if (key.kind == "buy" && !ordinaryBuy(key.entityId)) continue
            options[key] = action
        }
        if (initial !in options || options.size < 2) return base
        val left = if (context.deadline == Instant.MAX) 1_500L
            else Duration.between(Instant.now(), context.deadline).toMillis().coerceAtMost(1_500L)
        if (left < 400 || context.cancellation.isCancelled()) return base
        val upgrade = options.keys.firstOrNull { it.kind == "techUp" }
        val snapshot = mapOf(
            "round" to view.recruitTurn.coerceAtLeast(1), "tier" to view.tavernTier,
            "health" to hero.health, "armor" to hero.armor, "gold" to view.gold,
            "upgradeCost" to upgrade?.let { context.entity(it.entityId)?.tags?.get("COST")?.toIntOrNull() },
            "remainingMs" to context.remainingTurnTime().takeIf { it.isFinite() && it >= 0 }?.let { (it * 1000).toLong() },
            "board" to view.minions.map { row(it, false, Key("sell", it.id) in options) },
            "hand" to view.hand.map { card -> row(card, options.keys.any { it.kind == "play" && it.entityId == card.id }) },
            "shop" to view.shop.map { row(it, Key("buy", it.id) in options) },
            "actions" to options.keys.map { mapOf("kind" to it.kind, "entityId" to it.entityId, "position" to it.position) },
        )
        val result = client.request(mapOf("method" to "plan_recruit", "snapshot" to snapshot), left - 200, log)
            ?: return base
        if (result["ok"] != true || result["engine"] != "offline-recruit") return base
        val first = result["first"] as? Map<*, *> ?: return base
        val kind = first["kind"] as? String ?: return base
        val id = (first["entityId"] as? Number)?.toInt() ?: return base
        val position = (first["position"] as? Number)?.toInt()
        val selected = options[Key(kind, id, position)] ?: return base
        if (context.cancellation.isCancelled() || context.isExpired(Instant.now())) return Decision.Wait("等待新观测")
        log.info("public-recruit 决策，kind=$kind，entityId=$id，搜索深度=${result["searchedDepth"]}")
        return if (selected == preferred) base else context.action(selected)
    }
}
