// Verify the whole file repository before loading even the Android and
// Kotlin plugins. Offline resolution must never fall through to a registry.
pluginManagement {
    val checkout = rootDir.resolve("../..").canonicalFile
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
