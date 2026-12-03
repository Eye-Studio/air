import groovy.json.JsonSlurper
import java.io.File

plugins {
    id("com.android.application")
}

val airAndroidAbi = providers.gradleProperty("airAndroidAbi").orElse("arm64-v8a").get()
require(airAndroidAbi in setOf("arm64-v8a", "x86_64")) {
    "airAndroidAbi must be arm64-v8a or x86_64"
}

val airAndroidOpenXrProbe = when (val raw = providers.gradleProperty("airAndroidOpenXrProbe").orNull) {
    null, "0" -> false
    "1" -> true
    else -> error("airAndroidOpenXrProbe must be 0 or 1 (debug OpenXR probe opt-in)")
}
val airAndroidOpenXrGameplay = when (val raw = providers.gradleProperty("airAndroidOpenXrGameplay").orNull) {
    null, "0" -> false
    "1" -> true
    else -> error("airAndroidOpenXrGameplay must be 0 or 1 (debug OpenXR gameplay opt-in)")
}
val airAndroidFrameProfile = when (val raw = providers.gradleProperty("airAndroidFrameProfile").orNull) {
    null, "0" -> false
    "1" -> true
    else -> error("airAndroidFrameProfile must be 0 or 1 (debug frame-profile opt-in)")
}
val airAndroidOrbitDerivatives = providers.gradleProperty("airAndroidOrbitDerivatives").orElse("auto").get()
require(airAndroidOrbitDerivatives in setOf("auto", "0", "off")) {
    "airAndroidOrbitDerivatives must be auto, 0, or off"
}
val airAndroidOrbitDerivativesDir = providers.gradleProperty("airAndroidOrbitDerivativesDir").orNull
if (airAndroidOrbitDerivativesDir != null) {
    val file = File(airAndroidOrbitDerivativesDir)
    check(file.isAbsolute) { "airAndroidOrbitDerivativesDir must be an absolute path" }
    check(!(airAndroidOrbitDerivatives == "0" || airAndroidOrbitDerivatives == "off")) {
        "Cannot combine airAndroidOrbitDerivativesDir with airAndroidOrbitDerivatives off"
    }
}
check(!(airAndroidOpenXrProbe && airAndroidOpenXrGameplay)) {
    "airAndroidOpenXrProbe and airAndroidOpenXrGameplay are mutually exclusive"
}
val requestedRelease = gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }
check(!airAndroidOpenXrProbe || !requestedRelease) {
    "airAndroidOpenXrProbe is debug-only; release packaging is disabled"
}
check(!airAndroidOpenXrGameplay || !requestedRelease) {
    "airAndroidOpenXrGameplay is debug-only; release packaging is disabled"
}
check(!airAndroidFrameProfile || !requestedRelease) {
    "airAndroidFrameProfile is debug-only; release packaging is disabled"
}

val repositoryRoot = rootProject.file("../..")
val generatedHost = layout.buildDirectory.dir("generated/airAndroid/$airAndroidAbi")
val ownedPayload = generatedHost.map { it.dir("payload") }
val generatedJni = ownedPayload.map { it.dir("jniLibs") }
val generatedAssets = ownedPayload.map { it.dir("apkAssets") }

val buildAirAndroidNative = tasks.register<Exec>("buildAirAndroidNative") {
    workingDir(repositoryRoot)
    val builderArgs = mutableListOf(
        "node", rootProject.file("../../tools/build-android-native.mjs").absolutePath,
        "--output", ownedPayload.get().asFile.absolutePath,
        "--abi", airAndroidAbi
    )
    if (airAndroidOpenXrProbe) builderArgs += "--openxr-probe"
    if (airAndroidOpenXrGameplay) builderArgs += "--openxr-gameplay"
    if (airAndroidFrameProfile) builderArgs += "--frame-profile"
    if (airAndroidOrbitDerivatives == "0" || airAndroidOrbitDerivatives == "off") {
        builderArgs += "--orbit-derivatives-off"
    } else if (airAndroidOrbitDerivativesDir != null) {
        val dir = rootProject.file(airAndroidOrbitDerivativesDir).absolutePath
        builderArgs += listOf("--orbit-derivatives-dir", dir)
    }
    environment(
        mapOf(
            "AIR_ANDROID_ORBIT_DERIVATIVES" to when (airAndroidOrbitDerivatives) {
                "0", "off" -> "off"
                else -> "auto"
            },
        ),
    )
    commandLine(builderArgs)
    // Gradle precreates declared outputs; only the builder creates its owned child.
    outputs.dir(generatedHost)
    // Never accept a manually dropped .so or stale payload instead of the builder.
    outputs.upToDateWhen { false }
    outputs.cacheIf { false }
    doLast {
        val reportFile = ownedPayload.get().file("native-build-report.json").asFile
        check(reportFile.isFile) { "Missing native build report: $reportFile" }
        val report = JsonSlurper().parse(reportFile) as Map<*, *>
        check(report["schemaVersion"] == 1 && report["kind"] == "air-android-native-build") {
            "Unsupported native build report"
        }
        check(report["openXrProbe"] == airAndroidOpenXrProbe) {
            "native-build-report openXrProbe does not match airAndroidOpenXrProbe"
        }
        check(report["openXrGameplay"] == airAndroidOpenXrGameplay) {
            "native-build-report openXrGameplay does not match airAndroidOpenXrGameplay"
        }
        check(report["frameProfile"] == airAndroidFrameProfile) {
            "native-build-report frameProfile does not match airAndroidFrameProfile"
        }
        val library = generatedJni.get().file("$airAndroidAbi/libair_native.so").asFile
        check(library.isFile && library.length() > 0) { "Missing native library: $library" }
        val runtime = generatedAssets.get().dir("air-runtime").asFile.canonicalFile
        val manifest = runtime.resolve("manifest.json")
        check(manifest.isFile) { "Missing packaged asset manifest: $manifest" }
        val document = JsonSlurper().parse(manifest) as Map<*, *>
        check(document["schemaVersion"] == 1) { "Unsupported packaged asset manifest" }
        val files = document["files"] as? List<*> ?: error("Missing packaged asset inventory")
        check(files.isNotEmpty()) { "Empty packaged asset inventory" }
        files.forEach { entry ->
            val relative = (entry as? Map<*, *>)?.get("path") as? String
                ?: error("Missing packaged asset path")
            val asset = runtime.resolve(relative).canonicalFile
            check(relative.startsWith("assets/") && asset.toPath().startsWith(runtime.toPath()) && asset.isFile) {
                "Missing or escaping packaged asset: $relative"
            }
        }
        val orbit = report["orbitWorldTextureDerivatives"] as? Map<*, *>
        if (orbit != null) {
            val rel = orbit["packageRel"] as? String
                ?: error("Missing orbitWorldTextureDerivatives.packageRel")
            check(rel == "assets/orbit-world-texture-derivatives") { "Unexpected orbit derivative packageRel: $rel" }
            val packageDir = runtime.resolve(rel).canonicalFile
            check(packageDir.isDirectory) { "Missing packaged orbit derivative directory: $rel" }
            val derivativeManifest = packageDir.resolve("manifest.json")
            check(derivativeManifest.isFile) { "Missing orbit derivative manifest under $rel" }
            listOf("ground.prebaked.png", "night.prebaked.png").forEach { name ->
                check(packageDir.resolve(name).isFile) { "Missing orbit derivative PNG: $rel/$name" }
            }
        }
    }
}

android {
    namespace = "studio.eye.air"
    compileSdk = 36
    buildToolsVersion = "36.1.0"
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "studio.eye.air"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "0.0.1-internal"
        ndk { abiFilters += airAndroidAbi }
    }

    buildFeatures {
        buildConfig = false
        resValues = false
    }
    sourceSets.getByName("main") {
        java.setSrcDirs(emptyList<String>())
        jniLibs.setSrcDirs(listOf(buildAirAndroidNative.map { generatedJni.get().asFile }))
        assets.setSrcDirs(listOf(buildAirAndroidNative.map { generatedAssets.get().asFile }))
    }
    // XR immersive launcher category: debug-only merge overlay, never replace main manifest.
    if (airAndroidOpenXrGameplay) {
        sourceSets.getByName("debug") {
            manifest.srcFile(file("src/openxrGameplay/AndroidManifest.xml"))
        }
    }
}

// Official Khronos loader AAR (jniLibs merge) only for debug OpenXR probe/gameplay packaging.
dependencies {
    if (airAndroidOpenXrProbe || airAndroidOpenXrGameplay) {
        implementation("org.khronos.openxr:openxr_loader_for_android:1.1.65")
    }
}

// Internal debug APK only. No release packaging or signing contract.
androidComponents {
    beforeVariants(selector().withBuildType("release")) { it.enable = false }
}

tasks.named("preBuild") {
    dependsOn(buildAirAndroidNative)
}
