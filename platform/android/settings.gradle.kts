pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

check(gradle.gradleVersion == "8.13") {
    "Air Android requires Gradle 8.13; no wrapper distribution is bundled."
}

rootProject.name = "AirAndroidInternal"
include(":app")
