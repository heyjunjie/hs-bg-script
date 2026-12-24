plugins {
    application
}

java {
    toolchain.languageVersion.set(JavaLanguageVersion.of(25))
}
tasks.withType<JavaCompile>().configureEach {
    options.release.set(21)
    options.encoding = "UTF-8"
}

dependencies {
    implementation("com.fasterxml.jackson.core:jackson-databind:2.18.0")
    implementation(project(":shared:hs-game-core"))
    implementation(project(":shared:hs-builtin-strategy-core"))
}

application {
    mainClass.set("org.bgadvisor.reader.Advisor")
    applicationName = "bg-advisor"
}

distributions.main {
    contents {
        from(rootProject.file("LICENSE"))
        from(rootProject.file("NOTICE.md"))
        from(rootProject.file("README.md"))
    }
}
