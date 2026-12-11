plugins {
    id("com.android.application") version "8.8.2"
    id("org.jetbrains.kotlin.android") version "2.1.20"
}

android {
    namespace = "org.safevote.desk"
    compileSdk = 35
    buildToolsVersion = "35.0.0"
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    defaultConfig {
        applicationId = "org.safevote.practice"
        testInstrumentationRunner = "org.safevote.desk.PracticeCheck"
        minSdk = 28
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("practice-assets"))
}

kotlin.compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)

val buildSafeVoteWeb by tasks.registering(Exec::class) {
    workingDir("../..")
    commandLine("make", "wasm-practice")
}
val stagePractice by tasks.registering(Sync::class) {
    dependsOn(buildSafeVoteWeb)
    from("../../build/wasm/draft.html")
    rename("draft[.]html", "index.html")
    into(layout.buildDirectory.dir("practice-assets"))
}
tasks.named("preBuild") { dependsOn(stagePractice) }
