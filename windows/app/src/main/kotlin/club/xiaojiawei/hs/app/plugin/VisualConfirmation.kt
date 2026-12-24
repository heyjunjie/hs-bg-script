package club.xiaojiawei.hs.app.plugin

import club.xiaojiawei.hs.api.StateVersion
import club.xiaojiawei.hs.common.geometry.GameLayoutLocator.BoardSlot
import club.xiaojiawei.hs.common.geometry.GameLayoutLocator.CardModel
import club.xiaojiawei.hs.sdk.InteractionState
import club.xiaojiawei.hs.sdk.TargetObservation
import java.time.Instant

typealias SharedFrame = club.xiaojiawei.hs.vision.capture.SharedFrame
typealias ConfirmationOperationEnum = club.xiaojiawei.hs.runtime.ConfirmationOperationEnum

internal val ConfirmationOperationEnum.choiceBorder: BorderObjectTypeEnum?
    get() = when (this) {
        ConfirmationOperationEnum.DISCOVER_READY -> BorderObjectTypeEnum.DISCOVER
        ConfirmationOperationEnum.CHOOSE_ONE_READY -> BorderObjectTypeEnum.CHOOSE_ONE
        ConfirmationOperationEnum.TRINKET_READY -> BorderObjectTypeEnum.TRINKET
        else -> null
    }

/**
 * 单次请求的视觉检查目标
 * @author 肖嘉威
 * @date 2026/10/28 14:48
 */
data class VisualTarget(
    val operation: ConfirmationOperationEnum,
    val variant: String? = null,
    val candidateCount: Int? = null,
    val sourceCardId: String? = null,
    val parentBoardSlot: BoardSlot? = null,
    val firstModel: CardModel? = null,
    val powerAnchor: String? = null,
)

/**
 * 来源当前状态与对应画面证据
 * @author 肖嘉威
 * @date 2026/10/28 21:29
 */
data class SourceCheck(
    val state: InteractionState,
    val frameId: Long?,
    val capturedAt: Instant?,
    val mappingVersion: StateVersion?,
    val skipped: Boolean = false,
)

/**
 * 本次指向的目标状态与对应画面证据
 * @author 肖嘉威
 * @date 2026/10/28 21:29
 */
data class TargetCheck(val observation: TargetObservation, val skipped: Boolean = false)
