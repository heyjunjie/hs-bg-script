plugins {
    `java-library`
    id("org.jetbrains.kotlin.jvm")
}

dependencies {
    api(project(":shared:hs-game-automation"))
    api(project(":shared:hs-vision"))
    implementation(kotlin("reflect"))
    implementation("com.fasterxml.jackson.module:jackson-module-kotlin:2.18.0")
    implementation("net.java.dev.jna:jna:5.17.0")
    api("org.openpnp:opencv:4.9.0-0")
    testImplementation(kotlin("test-junit5"))
}

tasks.test {
    workingDir(rootProject.projectDir)
}
