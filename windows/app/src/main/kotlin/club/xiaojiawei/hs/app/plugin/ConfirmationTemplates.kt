package club.xiaojiawei.hs.app.plugin

import club.xiaojiawei.hs.app.consts.LARGE_SCREEN_DIR
import club.xiaojiawei.hs.automation.ActionVisualEvidence
import club.xiaojiawei.hs.common.geometry.RelativeRect
import club.xiaojiawei.hs.common.geometry.VisualLayoutEnum
import club.xiaojiawei.hs.vision.ImageTemplateMatcherOpenCV
import club.xiaojiawei.hs.vision.calibration.TemplateRegionBinding
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import java.nio.file.Path

/**
 * 在本地帧上匹配换牌与回合模板。只读取公开的对象坐标和模板数据。
 * @author 肖嘉威
 * @date 2026/12/24 23:18
 */
class ConfirmationTemplates(private val directory: Path = LARGE_SCREEN_DIR) : AutoCloseable {
    private data class Region(
        val binding: TemplateRegionBinding,
        val threshold: Double,
        val matcher: ImageTemplateMatcherOpenCV.Matcher,
    )
    private val pages = mutableMapOf<String, List<Region>>()
    private val mapper = jacksonObjectMapper()

    private fun load(id: String): List<Region> {
        val root = directory.toAbsolutePath().normalize()
        val page = mapper.readTree(root.resolve("result-templates/json/actions/$id.json").toFile())
        require(page.path("id").asText() == id && page.path("kind").asText() == "RESULT")
        val regions = page.path("regions")
        require(regions.isArray && !regions.isEmpty)
        val loaded = mutableListOf<Region>()
        try {
            for (region in regions) {
                require(region.path("coordinateSpace").asText() == "OBJECT")
                val rect = mapper.treeToValue(region.required("rect"), RelativeRect::class.java)
                val binding = TemplateRegionBinding(region.required("anchor").asText(), region.get("node")?.asText(), rect)
                val threshold = region.required("threshold").asDouble(Double.NaN)
                require(threshold in 0.0..1.0)
                val file = root.resolve(region.required("template").asText()).normalize()
                require(file.startsWith(root.resolve("result-templates/mt/actions")))
                val templates = ImageTemplateMatcherOpenCV.load(file).getOrThrow()
                val matcher = ImageTemplateMatcherOpenCV.prepare(templates).getOrThrow()
                loaded += Region(binding, threshold, matcher)
            }
            return loaded
        } catch (failure: Throwable) {
            loaded.forEach { it.matcher.close() }
            throw failure
        }
    }

    @Synchronized
    fun matches(target: VisualTarget, frame: SharedFrame): Boolean {
        val id = when (target.operation) {
            ConfirmationOperationEnum.END_TURN -> ActionVisualEvidence.OPPONENT_TURN
            ConfirmationOperationEnum.MULLIGAN_READY, ConfirmationOperationEnum.MULLIGAN ->
                ActionVisualEvidence.MULLIGAN_SCREEN
            else -> throw IllegalArgumentException("该操作不使用回合或换牌模板")
        }
        val image = frame.image
        val layout = DesktopGameLayout.locator(image.width, image.height, VisualLayoutEnum.LARGE_SCREEN) ?: return false
        return pages.getOrPut(id) { load(id) }.all { (binding, threshold, matcher) ->
            val area = binding.project(layout) ?: return@all false
            matcher.detect(image, area, threshold).getOrThrow().matched
        }
    }

    @Synchronized
    override fun close() {
        pages.values.flatten().forEach { it.matcher.close() }
        pages.clear()
    }

    companion object {
        val shared by lazy { ConfirmationTemplates() }
    }
}
