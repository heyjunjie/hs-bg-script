package org.bgadvisor.session

import club.xiaojiawei.hs.sdk.PluginContext
import club.xiaojiawei.hs.sdk.RunModeEnum
import club.xiaojiawei.hs.sdk.StrategyPlugin
import club.xiaojiawei.hs.sdk.plugin
import org.bgadvisor.session.internal.strategy.battlegrounds.BasicBattlegroundsStrategySession
import org.bgadvisor.session.internal.strategy.battlegrounds.BgEngineProcessClient
import org.bgadvisor.session.internal.strategy.battlegrounds.FirestoneV5BattlegroundsSession
import org.bgadvisor.session.internal.strategy.battlegrounds.tavernBuffClassifier
import java.nio.file.Path

/** 会话复用同一个插件级引擎。卸载后不能再启动后台进程。 */
class BattlegroundsPlugin : StrategyPlugin {
    private val engine = lazy {
        engineHome()?.let(BgEngineProcessClient::bundledAt)
    }

    private val planner = lazy {
        installationRoot()?.resolve("BG-Advisor/planner")?.let(BgEngineProcessClient::plannerAt)
    }

    override fun definition() = plugin("bg-advisor", "酒馆战棋助手", "0.3.0") {
        author = "heyjunjie"
        description = "使用宿主提供的对局观测、可用动作和执行回执。"
        strategy("tavern", "酒馆战棋 · 本地策略") {
            session { context ->
                FirestoneV5BattlegroundsSession(context.log(), localStrategy(context), null, extendedHistory = false)
            }
            description = "通过宿主执行选英雄、招募和抉择，保留实体目标校验和失败重试限制。"
            modes = setOf(RunModeEnum.BACON)
        }
        strategy("core-v5", "酒馆战棋 · Core v5") {
            session { context ->
                val client = engine.value
                val publicPlanner = if (client == null) planner.value?.let { RecruitPlanner(it, context.log()) } else null
                if (client == null) {
                    context.log().warn(if (publicPlanner == null) "未找到完整的本地引擎资源，本局使用本地策略"
                        else "完整引擎未配置，本局使用公开招募搜索和本地策略")
                }
                FirestoneV5BattlegroundsSession(
                    context.log(), localStrategy(context), client, extendedHistory = java.lang.Boolean.getBoolean("hs.bg.extendedHistory"),
                    refineRecruit = publicPlanner?.let { it::choose },
                )
            }
            description = "使用宿主已有的 Core v5 引擎。缺少完整资源时使用公开招募搜索和本地策略。"
            modes = setOf(RunModeEnum.BACON)
        }
    }

    private fun localStrategy(context: PluginContext): BasicBattlegroundsStrategySession {
        val services = context.services()
        return BasicBattlegroundsStrategySession(context.log(), tavernBuffClassifier(services)) {
            services.cards.battlegroundsMinionPool()?.keys
        }
    }

    override fun close() {
        if (engine.isInitialized()) engine.value?.close()
        if (planner.isInitialized()) planner.value?.close()
    }

    private fun engineHome(): Path? {
        val home = System.getProperty("hs.bg.engine.home")?.takeIf { it.isNotBlank() }
        if (home != null) {
            return runCatching { Path.of(home).takeIf { it.isAbsolute }?.normalize() }.getOrNull()
        }
        return installationRoot()
    }

    private fun installationRoot(): Path? {
        // 默认只接受标准安装布局中的宿主目录，避免从启动时的工作目录加载程序。
        val jar = Path.of(javaClass.protectionDomain.codeSource.location.toURI()).toAbsolutePath()
        return jar.parent?.takeIf { it.fileName.toString() == "bg-advisor" }
            ?.parent?.takeIf { it.fileName.toString() == "strategies" }
            ?.parent?.takeIf { it.fileName.toString() == "plugin" }?.parent
    }
}
