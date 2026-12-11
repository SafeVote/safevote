// Verify the whole file repository before loading even the Android and
// Kotlin plugins. Offline resolution must never fall through to a registry.
pluginManagement {
    val checkout = rootDir.resolve("../..").canonicalFile
    // A user-level Gradle override can select a different build JVM from
    // the launcher. Check the running process before loading any plugins.
    System.getenv("SAFEVOTE_ANDROID_JDK_SHA256")?.let { digest ->
        val home = File(System.getenv("JAVA_HOME") ?: error("Set JAVA_HOME")).canonicalFile
        val executable = ProcessHandle.current().info().command().orElseThrow()
        check(File(System.getProperty("java.home")).canonicalFile == home &&
            File(executable).canonicalFile == home.resolve("bin/java").canonicalFile) {
            "Gradle must run on the checked JAVA_HOME."
        }
        val verified = ProcessBuilder(
            "python3", "-IB", "scripts/android_jdk.py", "verify", digest
        ).directory(checkout).inheritIO().start().waitFor()
        check(verified == 0) { "Android JDK verification failed." }
    }
    val mirror = checkout.resolve("build/android-maven")
    check(mirror.isDirectory) { "Run make android-deps in the SafeVote checkout first." }
    val status = ProcessBuilder(
        "python3", "-IB", "scripts/android_maven.py", "verify", mirror.absolutePath
    ).directory(checkout).inheritIO().start().waitFor()
    check(status == 0) { "Android dependency verification failed." }
    repositories { maven { url = mirror.toURI() } }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { maven { url = rootDir.resolve("../../build/android-maven").canonicalFile.toURI() } }
}
rootProject.name = "SafeVoteDesk"
