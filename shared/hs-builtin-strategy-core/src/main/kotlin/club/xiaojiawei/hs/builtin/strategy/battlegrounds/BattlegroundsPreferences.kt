package club.xiaojiawei.hs.builtin.strategy.battlegrounds

/** 招募前瞻开关。酒馆策略无需加载构筑模式的蒙特卡洛配置。 */
internal object BattlegroundsPreferences {
    const val SIMULATION_KEY = "battlegrounds.simulation"

    fun simulationEnabled(config: Map<String, String>): Boolean =
        config[SIMULATION_KEY]?.toBooleanStrictOrNull() ?: true
}
