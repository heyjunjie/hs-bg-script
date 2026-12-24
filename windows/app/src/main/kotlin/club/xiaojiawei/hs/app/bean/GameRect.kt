package club.xiaojiawei.hs.app.bean

import club.xiaojiawei.hs.common.geometry.RelativeRect

/**
 * @author 肖嘉威 xjw580@qq.com
 * @date 2024/8/28 15:15
 */
open class GameRect @JvmOverloads constructor(
    left: Double,
    right: Double,
    top: Double,
    bottom: Double,
    angleDegrees: Double = 0.0,
) {
    internal constructor(rect: RelativeRect) : this(rect.left, rect.right, rect.top, rect.bottom, rect.angleDegrees)

    private val relative = RelativeRect(left, top, right, bottom, angleDegrees)
    val left: Double get() = relative.left
    val right: Double get() = relative.right
    val top: Double get() = relative.top
    val bottom: Double get() = relative.bottom
    val angleDegrees: Double get() = relative.angleDegrees

    internal fun relativeRect(): RelativeRect = relative

}
