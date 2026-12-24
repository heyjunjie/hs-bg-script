package club.xiaojiawei.hs.app.consts

import java.nio.file.Path

/** 本地视觉数据根目录，默认相对于项目根目录。 */
val DATA_DIR: Path by lazy { Path.of(System.getProperty("hs.dataDir", "data")).toAbsolutePath().normalize() }

val LARGE_SCREEN_DIR: Path by lazy {
    Path.of(System.getProperty("hs.largeScreenDir", DATA_DIR.resolve("visual-templates/large-screen").toString()))
        .toAbsolutePath().normalize()
}

/**
 * 大屏模板可独立于标定截图存放，手动选择的其他工作区自行管理截图。
 */
fun visualSourceRoot(directory: Path): Path {
    val root = directory.toAbsolutePath().normalize()
    return if (root == LARGE_SCREEN_DIR) DATA_DIR.resolve("visual-templates/large-screen") else root
}
