plugins {
    id("com.android.application") version "8.8.2"
    id("org.jetbrains.kotlin.android") version "2.1.20"
}

android {
    namespace = "org.safevote.desk"
    compileSdk = 35
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    defaultConfig {
        applicationId = "org.safevote.practice"
        minSdk = 28
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }
    sourceSets["main"].assets.srcDir("../../build/web/ui/web")
    sourceSets["main"].java.srcDir("../../clients/kotlin")
}

kotlin.compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)

val buildSafeVoteWeb by tasks.registering(Exec::class) {
    workingDir("../..")
    commandLine("make", "legacy-web")
}
tasks.named("preBuild") { dependsOn(buildSafeVoteWeb) }
