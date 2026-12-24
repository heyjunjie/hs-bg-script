package org.bgadvisor.host

import club.xiaojiawei.hs.automation.GameObservationPublication
import club.xiaojiawei.hs.automation.MulliganInput
import club.xiaojiawei.hs.core.ChannelSource
import club.xiaojiawei.hs.core.MemoryPowerLogReader
import club.xiaojiawei.hs.runtime.ActionExecutor
import club.xiaojiawei.hs.runtime.ActionResult
import club.xiaojiawei.hs.runtime.DispatchContext
import club.xiaojiawei.hs.runtime.GameStrategyCoordinator
import club.xiaojiawei.hs.runtime.InteractionObserver
import club.xiaojiawei.hs.runtime.Observation
import club.xiaojiawei.hs.sdk.PluginContext
import club.xiaojiawei.hs.sdk.StrategyFactory
import java.io.IOException
import java.time.Clock
import java.time.Duration
import java.util.Optional
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionStage

/**
 * 由宿主提供有界字节流、策略和动作执行器。通道归本会话独占，关闭时一并释放。
 * 使用方定期调用 [poll]，排队的动作在提交前仍须调用 [validateBeforeSend]。
 */
class MemoryStrategyHost @JvmOverloads constructor(
    private val source: ChannelSource,
    factory: StrategyFactory,
    config: PluginContext,
    executor: ActionExecutor,
    decisionBudget: Duration? = null,
    clock: Clock = Clock.systemUTC(),
    interactionObserver: InteractionObserver = InteractionObserver.UNAVAILABLE,
    private val mulligan: MulliganInput = MulliganInput(),
) : AutoCloseable {
    private val reader = MemoryPowerLogReader(source, UUID.randomUUID().toString())
    private val publication = GameObservationPublication()
    private var latest: Observation? = null
    private var disconnectedAt: ChannelSource.Cursor? = null
    private var closed = false

    private val checkedExecutor = object : ActionExecutor by executor {
        override fun execute(context: DispatchContext): CompletionStage<ActionResult> {
            val rejection = validateBeforeSend(context)
            if (rejection.isPresent) return CompletableFuture.completedFuture(
                ActionResult(context.actionId(), ActionResult.StatusEnum.REJECTED, rejection.get())
            )
            return executor.execute(context)
        }
    }
    private val coordinator = GameStrategyCoordinator(
        factory, config, clock, decisionBudget, checkedExecutor, interactionObserver,
    )

    /**
     * 消费一批字节并异步提交最新观测。许可和画面状态每次都由宿主明确提供。
     * 返回读取器原始结果，包含同步进度、身份及缺失历史等诊断。
     */
    @Synchronized
    @JvmOverloads
    @Throws(IOException::class)
    fun poll(
        inputAllowed: Boolean, presentationReady: Boolean,
        maxLines: Int = 8192, maxBytes: Int = 256 * 1024,
    ): MemoryPowerLogReader.PollResult {
        check(!closed) { "宿主会话已关闭" }
        try {
            val result = reader.poll(maxLines, maxBytes)
            if (result.sourceStatus == MemoryPowerLogReader.SourceStatusEnum.UNAVAILABLE) {
                disconnect()
                return result
            }
            // 短暂断开后，仅恢复可读而没有新字节时，不能把末帧再次当成当前观测。
            if (disconnectedAt != null && disconnectedAt == reader.consumedCursor) return result
            disconnectedAt = null
            val frame = result.frame
            // 分行期间保留已核实的会话及回执归属，是否允许下一步另由 caughtUp 限制。
            val available = !result.historyBoundaryMissing &&
                result.sourceStatus != MemoryPowerLogReader.SourceStatusEnum.WAITING_FOR_GAME
            val readiness = GameObservationPublication.readiness(
                frame, result.logIdentity, result.caughtUp, available, inputAllowed, presentationReady,
            )
            if (!available) publication.clear()
            publication.observeLog(frame, readiness, result.caughtUp) { _, _ -> }
            val player = readiness.observationPlayerId
            val observation = publication.observation(frame, readiness.decisionReady, player, mulligan)
            coordinator.observe(observation, player)
            latest = observation.takeIf { player != null }
            return result
        } catch (failure: Exception) {
            disconnect()
            throw failure
        }
    }

    /**
     * 重新检查 SDK 派发许可和通道写入位置。非空结果表示拒绝，调用方不能再使用原动作。
     */
    @Synchronized
    fun validateBeforeSend(context: DispatchContext): Optional<String> {
        val observation = latest
        if (closed || observation?.decisionReady != true) return Optional.of("宿主观测尚未就绪")
        if (context.sourceObservation.snapshot.version.sessionId != observation.snapshot.version.sessionId)
            return Optional.of("动作属于其他宿主会话")
        val invalid = context.validateBeforeSend()
        if (invalid.isPresent) return invalid
        val cursor = reader.consumedCursor ?: return Optional.of("没有已消费的通道位置")
        val probe = try {
            source.read(cursor, 0)
        } catch (failure: Exception) {
            disconnect()
            return Optional.of("无法复核通道状态")
        }
        if (probe.status != ChannelSource.StatusEnum.EMPTY || probe.identity != cursor.identity ||
            probe.startByteSequence != cursor.nextByteSequence || probe.writeByteSequence != cursor.nextByteSequence
        ) {
            disconnect()
            return Optional.of("通道已变化，等待下一次完整观测")
        }
        return context.validateBeforeSend()
    }

    private fun disconnect() {
        disconnectedAt = reader.consumedCursor
        latest?.let { coordinator.observe(it.copy(decisionReady = false, scopeActive = false), null) }
        latest = null
        publication.clear()
    }

    /** 将已派发动作的后续结果交回原会话。状态和证据均由宿主提供。 */
    @Synchronized
    fun observeResolution(outcome: ActionResult): CompletionStage<Boolean> {
        if (closed || latest == null) return CompletableFuture.completedFuture(false)
        return coordinator.observeResolution(outcome)
    }

    /** 异步协调器当前阶段和待处理动作。 */
    fun status(): GameStrategyCoordinator.Status = coordinator.status()

    /** 最近一次动作及其原始回执，可用于诊断。 */
    fun lastAction(): GameStrategyCoordinator.PendingAction? = coordinator.lastAction()

    /** 立即撤销派发许可，关闭字节源，返回等待会话回调结束的任务。 */
    @Synchronized
    @Throws(IOException::class)
    fun closeAsync(): CompletionStage<Void> {
        val done = coordinator.closeAsync()
        if (!closed) {
            closed = true
            latest = null
            publication.clear()
            reader.close()
        }
        return done
    }

    @Throws(IOException::class)
    override fun close() {
        closeAsync()
    }
}
