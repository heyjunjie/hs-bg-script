import java.security.MessageDigest
import java.util.HexFormat

plugins {
    `java-library`
    id("org.jetbrains.kotlin.jvm")
}

dependencies {
    compileOnly(project(":shared:hs-plugin-sdk"))
}

// 宿主优先加载自身类。只重定位策略的私有实现，SDK 类型始终从宿主取得。
val strategySources = layout.buildDirectory.dir("generated/sources/strategy")
val stageStrategy by tasks.registering(Sync::class) {
    from(rootProject.file("shared/hs-builtin-strategy-core/src/main/kotlin/club/xiaojiawei/hs/builtin")) {
        include("strategy/battlegrounds/**/*.kt", "strategy/ChoiceStrategySession.kt")
        filteringCharset = "UTF-8"
        filter { line: String -> line.replace("club.xiaojiawei.hs.builtin.", "org.bgadvisor.session.internal.") }
    }
    into(strategySources)
}

kotlin.sourceSets.main {
    kotlin.srcDir(files(strategySources).builtBy(stageStrategy))
}

tasks.jar {
    archiveFileName.set("plugin.jar")
    manifest.attributes(
        "Hearthstone-Api-Major" to "1",
        "Hearthstone-Api-Min-Revision" to "0",
    )
}

// 与宿主 SDK 分开装载，避免重复加载运行时或覆盖原有文件。
val hostLibrary by configurations.creating {
    isCanBeConsumed = false
    isTransitive = false
}

dependencies {
    hostLibrary(project(":hs-bg-host"))
}

tasks.register<Zip>("hostZip") {
    val nodeZip = providers.gradleProperty("nodeZip").map { rootProject.file(it) }
        .orElse(rootProject.file("reader/build/node-v24.18.0-win-x64.zip"))
    doFirst {
        val digest = MessageDigest.getInstance("SHA-256")
        nodeZip.get().inputStream().buffered().use { stream ->
            val buffer = ByteArray(65536)
            while (true) {
                val n = stream.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        check(HexFormat.of().formatHex(digest.digest()) ==
            "0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821") {
            "Node 发行文件摘要不匹配"
        }
    }
    group = "distribution"
    description = "将策略插件与供 JVM 宿主开发者使用的库打包"
    archiveFileName.set("BG-Advisor-Host-Plugin.zip")
    destinationDirectory.set(layout.buildDirectory.dir("distributions"))
    into("plugin/strategies/bg-advisor") { from(tasks.jar) }
    into("BG-Advisor") {
        from("README.md", rootProject.file("LICENSE"), rootProject.file("NOTICE.md"))
        into("planner") {
            from("planner/plan.cjs")
            from(rootProject.file("bg-engine")) {
                include("offline-recruit.cjs", "advisor-core/core-v5/tavern-curve.js")
                include(listOf("action-timing", "beam-selection", "decision-budget", "placement-value",
                    "state-semantics", "survival-risk").map { "advisor-core/brain/$it.js" })
            }
            from(zipTree(nodeZip)) {
                include("node-v24.18.0-win-x64/node.exe", "node-v24.18.0-win-x64/LICENSE")
                eachFile { path = "BG-Advisor/planner/$name" }
                includeEmptyDirs = false
            }
        }
        into("sdk") {
            from(hostLibrary) { rename { "hs-bg-host.jar" } }
            from(rootProject.file("hs-bg-host/README.md"))
        }
    }
}
