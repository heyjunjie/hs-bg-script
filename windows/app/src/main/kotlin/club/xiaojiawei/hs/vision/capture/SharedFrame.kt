package club.xiaojiawei.hs.vision.capture

import java.awt.image.BufferedImage
import java.time.Instant

/**
 * 内存中的离线画面及其时间，调用方负责释放。
 * @author 肖嘉威
 * @date 2026/12/24 23:18
 */
data class SharedFrame(val id: Long, val capturedAt: Instant, val image: FramePixels, val generation: Long = 0) :
    AutoCloseable {
    constructor(id: Long, capturedAt: Instant, image: BufferedImage) : this(
        id,
        capturedAt,
        FramePixels.fromImage(image)
    )

    fun retain() = copy(image = image.retain())
    override fun close() = image.close()
}
