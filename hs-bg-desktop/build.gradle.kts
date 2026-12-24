plugins {
    application
}

java {
    toolchain.languageVersion.set(JavaLanguageVersion.of(25))
}

tasks.withType<JavaCompile>().configureEach {
    options.release.set(21)
    options.encoding = "UTF-8"
    options.compilerArgs.add("-Xlint:deprecation")
}

dependencies {
    implementation(project(":hs-bg-host"))
    implementation("com.fasterxml.jackson.core:jackson-databind:2.18.0")
}

application {
    mainClass.set("org.bgadvisor.desktop.DesktopHost")
    applicationName = "bg-desktop"
}

// 只复用公开的协议样本与中文名称，不引入建议窗口或训练程序。
tasks.processResources {
    from(rootProject.file("reader/src/main/resources")) {
        include("demo.txt", "names-zh.properties")
    }
}
