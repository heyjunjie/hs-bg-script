package club.xiaojiawei.hs.app

import club.xiaojiawei.hs.vision.*
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestFactory
import org.junit.jupiter.api.io.TempDir
import java.awt.image.BufferedImage
import java.nio.file.Path
import kotlin.test.*

/**
 * 公开图形样本的模板定位回归
 * @author 肖嘉威
 * @date 2026/12/16 00:13
 */
class TemplateVisionTest {
    private val masks = checkNotNull(javaClass.getResource("/vision/markers.txt")).readText().trim().lines().associate {
        val (page, data) = it.split(" ")
        page to data.chunked(2).flatMap { row -> (7 downTo 0).map { (row.toInt(16) shr it) and 1 } }
    }
    private val templates = masks.mapValues { (_, pixels) ->
        val mean = pixels.average()
        ImageTemplates(listOf(Template(64, 8, 8, DoubleArray(64) { pixels[it] - mean })), 1f)
    }

    @TestFactory
    fun publicMarkers(): List<DynamicTest> = masks.flatMap { (page, pixels) ->
        listOf("center", "offset", "wide", "blank", "occluded", "blur").map { mode ->
            DynamicTest.dynamicTest("public VIS-01..03 $page $mode") {
                val scale = if (mode == "wide") 2 else 1
                val width = if (mode == "wide") 224 else 96
                val height = 64 * scale
                val dx = if (mode == "offset") -6 else if (mode == "wide") 4 else 0
                val dy = if (mode == "offset") 5 else 0
                val frame = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
                for (y in 0 until 8 * scale) for (x in 0 until 8 * scale) {
                    val i = y / scale * 8 + x / scale
                    val value = when (mode) {
                        "blank" -> 0
                        "occluded" -> if (y < 6) 0 else pixels[i] * 255
                        "blur" -> (pixels[i] + pixels[(i + 1) % 64] + pixels[(i + 8) % 64]) * 85
                        else -> pixels[i] * 255
                    }
                    frame.setRGB(width / 2 + (dx - 4) * scale + x, height / 2 + (dy - 4) * scale + y, value * 0x010101)
                }
                val radius = 4.0 * scale / width
                val rect = NormalizedRect(-radius, radius, -0.0625, 0.0625)
                val hits = templates.mapValues { ImageTemplateMatcher.detect(frame, rect, it.value, 0.99).getOrThrow() }
                    .filterValues { it.matched }
                if (mode in setOf("blank", "occluded", "blur")) assertTrue(hits.isEmpty(), hits.toString())
                else {
                    assertEquals(setOf(page), hits.keys)
                    assertEquals(dx, hits.getValue(page).offsetX)
                    assertEquals(dy, hits.getValue(page).offsetY)
                }
            }
        }
    }

    @Test
    fun vis04RejectsMissingCorruptAndClippedTemplates(@TempDir dir: Path) {
        val path = dir.resolve("VIS-04.mt")
        assertTrue(ImageTemplateMatcher.load(path).isFailure)
        path.toFile().writeBytes(ByteArray(32))
        assertTrue(ImageTemplateMatcher.load(path).isFailure)
        val frame = BufferedImage(64, 64, BufferedImage.TYPE_INT_RGB)
        val rect = NormalizedRect(-0.5, 0.0, -0.25, 0.25)
        assertTrue(ImageTemplateMatcher.detect(frame, rect, templates.getValue("hub"), 0.9).isFailure)
    }

}
