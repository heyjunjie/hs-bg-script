package club.xiaojiawei.hs.builtin.strategy.battlegrounds

import club.xiaojiawei.hs.api.*
import club.xiaojiawei.hs.builtin.strategy.ChoiceStrategySession
import club.xiaojiawei.hs.sdk.*
import java.time.Duration
import java.time.Instant

/**
 * 通过常驻战棋决策引擎调用 Core v5 与 Firestone 战斗模拟，并在不可用或超时时回退到内置基础酒馆策略。
 * @author 肖嘉威
 * @date 2026/12/20 07:22
 */
class FirestoneV5BattlegroundsSession internal constructor(
    private val log: PluginLog,
    private val fallback: BasicBattlegroundsStrategySession,
    private val client: BgEngineProcessClient?,
    private val extendedHistory: Boolean = true,
    private val refineRecruit: ((DecisionContext, List<GameAction>, Decision) -> Decision)? = null,
) : ChoiceStrategySession() {
    constructor(
        log: PluginLog,
        classifyBuff: (String) -> Boolean,
        loadMinionPool: () -> Set<CardId>?,
    ) : this(
        log,
        BasicBattlegroundsStrategySession(log, classifyBuff, loadMinionPool),
        BgEngineProcessClient.shared,
    )

    private data class OfferKey(
        val session: String,
        val epoch: Long,
        val options: StateVersion?,
        val request: RequestKindEnum,
        val choiceId: Int?,
        val candidates: List<Int>,
    )

    private var offerKey: OfferKey? = null
    private val rejected = linkedSetOf<GameAction>()
    private val timedOut = mutableSetOf<GameAction>()
    private var recruitKey: Triple<String, Long, Int>? = null
    private val failedSpells = mutableMapOf<Int, String>()
    private var pendingSpell: SpellAttempt? = null

    private class SpellAttempt(val decisionId: String, val action: GameAction.PlayCard, val cardId: String) {
        var sentActionId: String? = null
    }

    private var lastSession: SessionStart? = null
    private var closed = false

    override fun onSessionStart(context: SessionStart) {
        lastSession = context
        val strategy = when {
            client != null -> "core-v5"
            refineRecruit != null -> "public-recruit"
            else -> "tavern"
        }
        log.info("酒馆策略会话开始，strategy=$strategy")
        client?.warmupAsync(log)
        fallback.onSessionStart(context)
    }

    override fun beforeDecision(context: DecisionContext): Decision? {
        check(!closed) { "酒馆策略会话已关闭" }
        val view = context.battlegrounds
        if (view.isTimewarpInProgress && context.requestKind == RequestKindEnum.TURN) {
            return Decision.Wait("等待时空扭曲酒馆选择")
        }
        if (!view.isBattlegrounds) return Decision.Wait("等待酒馆对局")
        val phase = view.phase
        val shopping = context.requestKind == RequestKindEnum.CHOICE && context.choice.isTimewarpedTavern
        if (phase == BattlegroundsView.PhaseEnum.COMBAT && !shopping) {
            return Decision.Wait("等待酒馆招募或选择阶段")
        }
        if (phase == BattlegroundsView.PhaseEnum.FINISHED ||
            (phase == BattlegroundsView.PhaseEnum.UNKNOWN && context.requestKind != RequestKindEnum.CHOICE)
        ) {
            return Decision.Wait("等待酒馆招募或选择阶段")
        }
        val state = context.snapshot
        val choice = context.choiceId?.let { state.choice(context.playerId, it) }
        val key = OfferKey(
            state.version.sessionId,
            state.version.epoch,
            context.observation.actionVersion,
            context.requestKind,
            context.choiceId,
            choice?.offeredEntityIds.orEmpty(),
        )
        if (key != offerKey) {
            offerKey = key
            rejected.clear()
            timedOut.clear()
        }
        return null
    }

    override fun onHeroSelection(context: DecisionContext): Decision {
        if (client == null) return fallback.decide(context)
        val actions = context.heroSelections
        if (actions.isEmpty()) return useBasic(context, "没有可选英雄")
        val candidates = actions.mapIndexedNotNull { idx, action ->
            val entity = context.entity(action.entityId) ?: return@mapIndexedNotNull null
            linkedMapOf<String, Any?>(
                "actionIndex" to idx,
                "entityId" to entity.id,
                "cardId" to entity.cardId,
                "tags" to entity.tags,
            )
        }
        val payload = basePayload("select_hero", context, computeBudgetMs(context, 4_000L))
        payload["candidates"] = candidates
        val result = requestDecision(context, payload, computeRpcTimeoutMs(context, 6_000L))
        val pickedIndex = (result?.get("actionIndex") as? Number)?.toInt()
        if (pickedIndex != null && pickedIndex in actions.indices) {
            val ordered = listOf(actions[pickedIndex]) + actions.filterIndexed { i, _ -> i != pickedIndex }
            return chooseRanked(context, ordered.map { context.action(it) })
        }
        return useBasic(context, if (result == null) "选英雄请求失败" else "英雄索引无效")
    }

    override fun onChoice(context: DecisionContext, choice: ChoiceContext): Decision =
        selectWithEngineOrFallback(context, choice)

    override fun onTrinketSelection(context: DecisionContext, choice: ChoiceContext): Decision =
        selectWithEngineOrFallback(context, choice)

    private fun selectWithEngineOrFallback(context: DecisionContext, choice: ChoiceContext): Decision {
        if (client == null) return fallback.decide(context)
        val candidates = choice.candidates
        if (candidates.isEmpty()) return useBasic(context, "没有候选实体")
        val view = context.battlegrounds
        val payload = basePayload("select_choice", context, computeBudgetMs(context, 2_500L))
        payload["choiceId"] = choice.offer.id
        payload["isTrinket"] = choice.isTrinketSelection
        payload["isTimewarp"] = choice.isTimewarpedTavern
        payload["minChoices"] = choice.minChoices
        payload["maxChoices"] = choice.maxChoices
        payload["chronum"] = view.chronum
        payload["candidates"] = candidates.mapIndexed { idx, entity ->
            linkedMapOf<String, Any?>(
                "actionIndex" to idx,
                "id" to entity.id,
                "cardId" to entity.cardId,
                "name" to entity.name,
                "zone" to entity.zone.name,
                "zonePosition" to entity.zonePosition,
                "controller" to entity.controllerId,
                "cardType" to entity.cardType.name,
                "attack" to entity.attack,
                "health" to entity.health,
                "damage" to entity.damage,
                "armor" to entity.armor,
                "cost" to entity.cost,
                "timewarpPrice" to entity.timewarpPrice,
                "tags" to entity.tags,
            )
        }
        val result = requestDecision(context, payload, computeRpcTimeoutMs(context, 5_000L))
        if (result != null) {
            if (result["wait"] == true) {
                return Decision.Wait(result["reason"]?.toString() ?: "等待可用选择")
            }
            val rawIds = (result["entityIds"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() }.orEmpty()
            val chosen = rawIds.mapNotNull { id -> candidates.firstOrNull { it.id == id } }
            if (chosen.size in choice.minChoices..choice.maxChoices) {
                val decision = choice.choose(chosen)
                if (decision.action !in rejected) {
                    return decision
                }
            }
        }
        return useBasic(context, if (result == null) "抉择请求失败" else "抉择无效或已被拒绝")
    }

    override fun onTurn(context: DecisionContext): Decision {
        val state = context.snapshot
        val turn = state.turn.takeIf { it > 0 } ?: context.battlegrounds.recruitTurn
        val key = Triple(state.version.sessionId, state.version.epoch, turn)
        if (recruitKey != key) {
            recruitKey = key
            failedSpells.clear()
        }
        pendingSpell = null
        val decision = decideTurn(context)
        val action = (decision as? Decision.Action)?.action as? GameAction.PlayCard ?: return decision
        val source = context.entity(action.entityId) ?: return decision
        if (action.targetEntityIds.isNotEmpty() && source.isSpell && source.zone == ZoneEnum.HAND) {
            if (failedSpells[source.id] == source.cardId) return Decision.Wait("本轮已停止重试该指向法术")
            pendingSpell = SpellAttempt(context.decisionId, action, source.cardId)
            val targets = action.targetEntityIds.joinToString { id ->
                val target = context.entity(id)
                val area = when {
                    target == null -> "unknown"
                    target.zone == ZoneEnum.HAND -> "hand"
                    target.controllerId == context.playerId -> "board"
                    target in context.battlegrounds.shop -> "shop"
                    else -> "other"
                }
                "$id/${target?.cardId}/$area"
            }
            log.info("bg-engine 指向法术，decisionId=${context.decisionId}，cardId=${source.cardId}，entityId=${source.id}，targets=$targets")
        }
        return decision
    }

    private fun decideTurn(context: DecisionContext): Decision {
        val available = context.actions.all.filterNot { action ->
            action in rejected ||
                action is GameAction.UsePower && context.entity(action.entityId)?.cardId == DOUBLE_TIME ||
                action is GameAction.PlayCard && action.targetEntityIds.isNotEmpty() &&
                failedSpells[action.entityId]?.let { it == context.entity(action.entityId)?.cardId } == true
        }
        if (available.isEmpty()) {
            return Decision.Wait(
                if (rejected.isEmpty()) "当前没有需要执行的酒馆动作" else "等待新的客户端选项",
                recruitComplete = rejected.isEmpty(),
            )
        }
        if (client == null) {
            val base = decideBasic(context, available)
            return refineRecruit?.invoke(context, available, base) ?: base
        }
        val budgetMs = computeBudgetMs(context, 1_500L)
        val choiceIds = available.mapNotNullTo(mutableSetOf()) { (it as? GameAction.PlayCard)?.choiceEntityId }
        val payload = basePayload("decide_turn", context, budgetMs, choiceIds)
        payload["legalActions"] = available.mapIndexed { idx, action -> encodeAction(context, idx, action) }
        val result = requestDecision(context, payload, computeRpcTimeoutMs(context, budgetMs + 3_500L))
        if (result != null) {
            if (result["wait"] == true) {
                val complete = result["recruitComplete"] == true && rejected.isEmpty()
                return Decision.Wait(
                    result["reason"]?.toString() ?: "本回合招募已完成",
                    recruitComplete = complete,
                )
            }
            val pickedIndex = (result["actionIndex"] as? Number)?.toInt()
            val selected = pickedIndex?.let(available::getOrNull)
            val play = (result["audit"] as? Map<*, *>)?.get("play") as? Map<*, *>
            if (play != null) {
                val targets = (play["targetEntityIds"] as? List<*>)?.map { (it as? Number)?.toInt() }
                if (play["bound"] != true || selected !is GameAction.PlayCard ||
                    (play["entityId"] as? Number)?.toInt() != selected.entityId ||
                    play["cardId"] != context.entity(selected.entityId)?.cardId || targets != selected.targetEntityIds
                ) {
                    log.warn("bg-engine 计划目标与宿主选项不符，decisionId=${context.decisionId}，actionIndex=$pickedIndex")
                    return Decision.Wait("等待更新目标选项")
                }
            }
            if (selected != null && selected !in rejected) return context.action(selected)
        }
        return decideBasic(context, available, if (result == null) "招募请求失败" else "招募动作无效或已被拒绝")
    }

    private fun decideBasic(context: DecisionContext, available: List<GameAction>, reason: String? = null): Decision {
        // 只考虑本次可用动作，避免基础策略优先挑中刚刚失败的法术而阻塞其他牌。
        fallback.turnCandidates = available.toSet()
        return try {
            if (reason == null) fallback.decide(context) else useBasic(context, reason)
        } finally {
            fallback.turnCandidates = null
        }
    }

    private fun useBasic(context: DecisionContext, reason: String): Decision {
        log.warn("bg-engine 回退基础酒馆，decisionId=${context.decisionId}，原因=$reason")
        return fallback.decide(context)
    }

    private fun requestDecision(
        context: DecisionContext,
        payload: Map<String, Any?>,
        timeoutMs: Long,
    ): Map<String, Any?>? {
        val method = payload["method"]
        val options = (payload["legalActions"] ?: payload["candidates"]) as? List<*>
        val key = "decisionId=${context.decisionId}，method=$method，turn=${context.snapshot.turn}"
        log.debug("bg-engine 发送局面，$key，候选数=${options?.size}，含上次战斗=${payload.containsKey("lastCombat")}")
        val result = client?.request(payload, timeoutMs, log) ?: return null
        val audit = (result["audit"] as? Map<*, *>).orEmpty()
        val combat = audit["combat"] as? Map<*, *>
        val simulation = when {
            audit["engine"] == "firestone-positioning" && result["kind"] == "MOVE_MINION" -> "positioning"
            combat?.get("rankable") == true && ((combat["searched"] as? Number)?.toInt() ?: 0) > 0 -> "compared"
            ((audit["evaluatedLines"] as? Number)?.toInt() ?: 0) > 0 -> "rerank"
            else -> "none"
        }
        log.info(buildString {
            append("bg-engine 决策回执，$key，engine=${audit["engine"] ?: "bg-engine"}")
            if (result["wait"] == true) append("，wait=true")
            audit["searchStop"]?.let { append("，首次计算中断=$it，重新计算=${audit["replanned"] == true}") }
            result["kind"]?.let { append("，kind=$it") }
            result["actionIndex"]?.let { append("，actionIndex=$it") }
            (audit["play"] as? Map<*, *>)?.let {
                append("，cardId=${it["cardId"]}，entityId=${it["entityId"]}，计划目标=${it["targetEntityIds"]}，bound=${it["bound"]}")
            }
            (result["entityIds"] as? List<*>)?.let { append("，选中数=${it.size}") }
            audit["knownOpponents"]?.let { append("，knownOpponents=$it") }
            audit["rerank"]?.let { append("，rerank=$it，evaluatedLines=${audit["evaluatedLines"]}") }
            if (combat != null) {
                append("，Firestone 站位模拟 iterations=${combat["iterations"]}，searched=${combat["searched"]}")
                append("，rankable=${combat["rankable"]}，seenTurn=${combat["seenTurn"]}")
            }
            append("，simulation=$simulation")
        })
        return result
    }

    override fun onActionFeedback(feedback: ActionFeedback) {
        super.onActionFeedback(feedback)
        fallback.onActionFeedback(feedback)
        val attempt = pendingSpell
        val sameAttempt = attempt != null && attempt.decisionId == feedback.decisionId && attempt.action == feedback.action
        if (attempt != null && sameAttempt && feedback.status == ActionFeedback.StatusEnum.SENT) {
            attempt.sentActionId = feedback.actionId
        }
        if (attempt != null && sameAttempt && feedback.status != ActionFeedback.StatusEnum.SENT &&
            (attempt.sentActionId == null || attempt.sentActionId == feedback.actionId)
        ) {
            pendingSpell = null
            when (feedback.status) {
                ActionFeedback.StatusEnum.REJECTED, ActionFeedback.StatusEnum.TIMED_OUT, ActionFeedback.StatusEnum.UNKNOWN -> {
                    // 发送前的授权拒绝没有进入指向流程，仍按原选项版本处理。
                    if (attempt.sentActionId != null || feedback.status != ActionFeedback.StatusEnum.REJECTED ||
                        feedback.submittedTargetCount != null ||
                        "指向" in feedback.detail || "目标" in feedback.detail
                    ) {
                        failedSpells[attempt.action.entityId] = attempt.cardId
                        log.warn(
                            "bg-engine 本轮停止重试指向法术，decisionId=${attempt.decisionId}，cardId=${attempt.cardId}，" +
                                "entityId=${attempt.action.entityId}，status=${feedback.status}"
                        )
                    }
                }
                else -> Unit
            }
        }
        when (feedback.status) {
            ActionFeedback.StatusEnum.REJECTED, ActionFeedback.StatusEnum.UNKNOWN -> {
                if (feedback.observationVersion == feedback.sourceVersion) {
                    rejected += feedback.action
                }
            }

            ActionFeedback.StatusEnum.TIMED_OUT -> {
                val action = feedback.action
                if (feedback.observationVersion == feedback.sourceVersion &&
                    (action !is GameAction.Buy && action !is GameAction.UsePower || !timedOut.add(action))
                ) {
                    rejected += action
                }
            }

            else -> Unit
        }
        if (client == null) return
        val start = lastSession ?: return
        val payload = linkedMapOf<String, Any?>(
            "method" to "feedback",
            "session" to linkedMapOf(
                "sessionId" to start.initialVersion.sessionId,
                "epoch" to start.initialVersion.epoch,
                "playerId" to start.playerId,
            ),
            "status" to feedback.status.name,
            "action" to mapOf("desc" to feedback.action.toString()),
        )
        val reply = client.request(payload, 500L, log)
        val message = "bg-engine 动作反馈，decisionId=${feedback.decisionId}，actionId=${feedback.actionId}，status=${feedback.status}"
        if (reply?.get("ok") == true) log.info("$message，已收到回执") else log.warn("$message，未收到有效回执")
    }

    override fun close() {
        if (closed) return
        closed = true
        lastSession?.let { start ->
            val payload = linkedMapOf<String, Any?>(
                "method" to "end_session",
                "session" to linkedMapOf(
                    "sessionId" to start.initialVersion.sessionId,
                    "epoch" to start.initialVersion.epoch,
                    "playerId" to start.playerId,
                ),
            )
            client?.request(payload, 500L, null)
        }
        fallback.close()
    }

    private fun basePayload(
        method: String,
        context: DecisionContext,
        budgetMs: Long,
        choiceIds: Set<Int> = emptySet(),
    ): MutableMap<String, Any?> {
        val history = if (extendedHistory) context.observation.history else null
        val payload = snapshotPayload(
            context.battlegrounds, history?.clientBuild, context.remainingTurnTime().takeIf { it.isFinite() }, budgetMs, choiceIds
        )
        payload["method"] = method
        val combat = history?.lastCombat?.battlegrounds(context.playerId)
        if (combat != null && combat.phase == BattlegroundsView.PhaseEnum.COMBAT &&
            combat.opponentPlayerId != null && combat.opponentPlayerId != context.playerId
        ) {
            payload["lastCombat"] = snapshotPayload(combat, history.clientBuild)
        }
        return payload
    }

    private fun snapshotPayload(
        view: BattlegroundsView,
        clientBuild: Int?,
        remainingSec: Double? = null,
        budgetMs: Long? = null,
        choiceIds: Set<Int> = emptySet(),
    ): MutableMap<String, Any?> {
        val snap = view.snapshot
        val session = linkedMapOf<String, Any?>(
            "sessionId" to snap.version.sessionId,
            "epoch" to snap.version.epoch,
            "revision" to snap.version.revision,
            "playerId" to view.playerId,
            "clientBuild" to clientBuild,
            "gameType" to snap.gameType,
            "step" to snap.step,
            "turn" to snap.turn,
            "remainingTurnTimeSec" to remainingSec,
            "budgetMs" to budgetMs,
            "playersAlive" to snap.entities.values.count {
                it.cardType == CardTypeEnum.HERO && it.zone == ZoneEnum.SETASIDE &&
                    it.tags["PLAYSTATE"] !in TERMINAL_STATES
            }.coerceIn(1, 8),
        )
        val viewMap = linkedMapOf<String, Any?>(
            "phase" to view.phase.name,
            "tavernTier" to view.tavernTier,
            "recruitTurn" to view.recruitTurn,
            "gold" to view.gold,
            "triples" to view.triples,
            "chronum" to view.chronum,
            "isTimewarpInProgress" to view.isTimewarpInProgress,
            "opponentPlayerId" to view.opponentPlayerId,
            "opponentHeroId" to view.opponentHero?.id,
        )
        val entities = snap.entities.values.filter {
            isRelevantEntity(it) || it.zone == ZoneEnum.SETASIDE && it.id in choiceIds
        }.map { entity ->
            linkedMapOf<String, Any?>(
                "id" to entity.id,
                "cardId" to entity.cardId,
                "name" to entity.name,
                "zone" to entity.zone.name,
                "zonePosition" to entity.zonePosition,
                "controller" to entity.controllerId,
                "cardType" to entity.cardType.name,
                "attack" to entity.attack,
                "health" to entity.health,
                "damage" to entity.damage,
                "armor" to entity.armor,
                "cost" to entity.cost,
                "playerId" to entity.tags["PLAYER_ID"],
                "tags" to entity.tags,
            )
        }
        return linkedMapOf(
            "session" to session,
            "view" to viewMap,
            "entities" to entities,
        )
    }

    private fun isRelevantEntity(entity: EntitySnapshot): Boolean {
        val zone = entity.zone
        if (zone == ZoneEnum.PLAY || zone == ZoneEnum.HAND || zone == ZoneEnum.SECRET) return true
        return entity.cardType == CardTypeEnum.GAME || entity.cardType == CardTypeEnum.PLAYER ||
            entity.cardType == CardTypeEnum.HERO && zone == ZoneEnum.SETASIDE
    }

    private fun encodeAction(context: DecisionContext, index: Int, action: GameAction): Map<String, Any?> = when (action) {
        is GameAction.Buy -> linkedMapOf(
            "index" to index,
            "kind" to "BUY",
            "entityId" to action.entityId,
            "buyerId" to BattlegroundsActions.protocolSource(context.snapshot, context.playerId, action),
            "targetEntityIds" to emptyList<Int>(),
        )
        is GameAction.Sell -> linkedMapOf("index" to index, "kind" to "SELL", "entityId" to action.entityId, "targetEntityIds" to emptyList<Int>())
        is GameAction.Refresh -> linkedMapOf("index" to index, "kind" to "REFRESH", "entityId" to action.entityId, "targetEntityIds" to emptyList<Int>())
        is GameAction.Freeze -> linkedMapOf("index" to index, "kind" to "FREEZE", "entityId" to action.entityId, "targetEntityIds" to emptyList<Int>())
        is GameAction.UpgradeTavern -> linkedMapOf("index" to index, "kind" to "UPGRADE_TAVERN", "entityId" to action.entityId, "targetEntityIds" to emptyList<Int>())
        is GameAction.ActivateTavernButton -> linkedMapOf("index" to index, "kind" to "ACTIVATE_TAVERN_BUTTON", "entityId" to action.entityId, "targetEntityIds" to emptyList<Int>())
        is GameAction.MoveMinion -> linkedMapOf("index" to index, "kind" to "MOVE_MINION", "entityId" to action.entityId, "targetEntityIds" to emptyList<Int>(), "position" to action.position)
        is GameAction.PlayCard -> linkedMapOf(
            "index" to index,
            "kind" to "PLAY_CARD",
            "entityId" to action.entityId,
            "targetEntityIds" to action.targetEntityIds,
            "position" to action.position,
            "choiceEntityId" to action.choiceEntityId,
            "magneticTargetEntityId" to action.magneticTargetEntityId,
        )

        is GameAction.UsePower -> linkedMapOf(
            "index" to index,
            "kind" to "USE_POWER",
            "entityId" to action.entityId,
            "targetEntityIds" to listOfNotNull(action.targetEntityId),
            "abilityEntityId" to action.abilityEntityId,
        )

        else -> linkedMapOf("index" to index, "kind" to action.javaClass.simpleName.uppercase(), "entityId" to 0, "targetEntityIds" to emptyList<Int>())
    }

    private fun computeBudgetMs(context: DecisionContext, defaultBudgetMs: Long): Long {
        if (context.deadline == Instant.MAX) return defaultBudgetMs
        val remaining = Duration.between(Instant.now(), context.deadline).toMillis()
        return (remaining - 800L).coerceIn(150L, defaultBudgetMs)
    }

    private fun computeRpcTimeoutMs(context: DecisionContext, defaultTimeoutMs: Long): Long {
        if (context.deadline == Instant.MAX) return defaultTimeoutMs
        val remaining = Duration.between(Instant.now(), context.deadline).toMillis()
        return (remaining - 200L).coerceIn(200L, defaultTimeoutMs)
    }

    private companion object {
        const val DOUBLE_TIME = "BG35_HERO_001p"
        val TERMINAL_STATES = setOf("LOST", "CONCEDED")
    }
}
