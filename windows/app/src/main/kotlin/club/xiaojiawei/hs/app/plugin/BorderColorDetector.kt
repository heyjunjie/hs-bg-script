package club.xiaojiawei.hs.app.plugin

import club.xiaojiawei.hs.automation.ActionSources
import club.xiaojiawei.hs.common.geometry.BandAdjustment
import club.xiaojiawei.hs.common.geometry.GameLayoutLocator
import club.xiaojiawei.hs.common.geometry.PixelRect
import club.xiaojiawei.hs.common.geometry.VisualLayoutEnum
import club.xiaojiawei.hs.runtime.ConfirmationOperationEnum
import club.xiaojiawei.hs.sdk.InteractionState
import club.xiaojiawei.hs.sdk.TargetabilityEnum
import club.xiaojiawei.hs.vision.capture.FramePixels
import club.xiaojiawei.hs.vision.BorderCoverage
import java.awt.image.BufferedImage
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * 在已定位对象的局部边框区域检测交互颜色
 * @author 肖嘉威
 * @date 2026/10/28 21:35
 */
object BorderColorDetector {
    fun signals(
        image: FramePixels, profile: BorderProfile, target: VisualTarget, rules: BorderRules,
    ): Set<BorderSignalEnum> {
        val type = target.operation.choiceBorder ?: return emptySet()
        val locator = DesktopGameLayout.locator(image.width, image.height, VisualLayoutEnum.LARGE_SCREEN)
            ?: return emptySet()
        val choice = locator.firstChoice(
            target.candidateCount ?: return emptySet(), target.firstModel ?: return emptySet(), target.sourceCardId,
            subOptions = target.operation == ConfirmationOperationEnum.CHOOSE_ONE_READY,
            parentBoardSlot = target.parentBoardSlot,
        ) ?: return emptySet()
        val band = rules.sampleBand(type, choice, locator.viewport.bounds) ?: return emptySet()
        return signalsAtPixels(image, band, profile.colors)
    }

    fun signalsAtPixels(
        image: FramePixels, band: PixelRect, colors: Map<BorderSignalEnum, BorderColor>,
    ): Set<BorderSignalEnum> = BorderCoverage.signals(coverage(image, band, colors), colors)

    fun coverage(
        image: FramePixels, band: PixelRect, colors: Map<BorderSignalEnum, BorderColor>,
    ): Map<BorderSignalEnum, Double> = image.retain().use { held ->
        val pixels = listOf(band)
        val bytes = held.buffer()
        val coverage = measure(held.width, held.height, pixels, colors) { x, y ->
            bytes.getInt(y * held.rowPitch + x * 4)
        }
        coverage
    }

    fun coverage(
        image: BufferedImage,
        regions: List<PixelRect>,
        colors: Map<BorderSignalEnum, BorderColor>,
    ): Map<BorderSignalEnum, Double> = measure(image.width, image.height, regions, colors, image::getRGB)

    /**
     * 静止随从的两侧肩线共用同一个位移。平移最多一条采色带厚度，逐侧核对遮挡和覆盖率。
     */
    internal fun matchesMinionShoulders(
        image: FramePixels, target: GameLayoutLocator.Located, colors: Map<BorderSignalEnum, BorderColor>,
    ): Boolean {
        val right = target.sampleBand ?: return false
        val center = target.anchor ?: return false
        if (right.angleDegrees != 45.0 || right.midpoint().x <= center.x || right.midpoint().y >= center.y) return false
        val twiceX = (2 * center.x).roundToInt()
        val left = PixelRect(twiceX - right.right, right.top, twiceX - right.left, right.bottom, -right.angleDegrees)
        val step = (right.height / sqrt(2.0)).roundToInt()
        if (step <= 0) return false
        val viewport = PixelRect(0, 0, image.width, image.height)
        fun visible(band: PixelRect): PixelRect? {
            val adjustment = BandAdjustment.from(right, band.rotatedRect()) ?: return null
            return target.adjustedBand(adjustment, viewport)
        }
        var match: List<PixelRect>? = null
        image.retain().use { held ->
            val bytes = held.buffer()
            fun signals(band: PixelRect): Set<BorderSignalEnum> {
                val coverage = measure(held.width, held.height, listOf(band), colors) { x, y ->
                    bytes.getInt(y * held.rowPitch + x * 4)
                }
                return BorderCoverage.signals(coverage, colors)
            }
            val offsets = intArrayOf(-step, 0, step)
            for (dx in offsets) for (dy in offsets) {
                val a = visible(right.translated(dx, dy)) ?: continue
                val b = visible(left.translated(dx, dy)) ?: continue
                val first = signals(a)
                val second = signals(b)
                if (BorderSignalEnum.FORBIDDEN in first || BorderSignalEnum.FORBIDDEN in second) return false
                if (BorderSignalEnum.ALLOWED in first && BorderSignalEnum.ALLOWED in second) match = listOf(a, b)
            }
        }
        return match != null
    }

    private fun measure(
        imageWidth: Int, imageHeight: Int, regions: List<PixelRect>,
        colors: Map<BorderSignalEnum, BorderColor>, pixel: (Int, Int) -> Int,
    ): Map<BorderSignalEnum, Double> {
        val imageBounds = PixelRect(0, 0, imageWidth, imageHeight)
        regions.forEach {
            require(imageBounds.contains(it)) { "边框采样区域超出画面或没有有效像素" }
        }
        return BorderCoverage.measure(regions, colors, pixel)
    }

    fun source(signals: Set<BorderSignalEnum>, profile: BorderProfile): InteractionState = ActionSources.readiness(
        BorderSignalEnum.READY in signals, BorderSignalEnum.CONDITION in signals, BorderSignalEnum.CONDITION in profile.colors,
    )

    fun target(signals: Set<BorderSignalEnum>): TargetabilityEnum =
        ActionSources.targetability(BorderSignalEnum.ALLOWED in signals, BorderSignalEnum.FORBIDDEN in signals)
}
