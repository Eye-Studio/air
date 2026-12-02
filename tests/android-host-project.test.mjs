import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const settings = read('platform/android/settings.gradle.kts');
const root = read('platform/android/build.gradle.kts');
const properties = read('platform/android/gradle.properties');
const app = read('platform/android/app/build.gradle.kts');
const manifest = read('platform/android/app/src/main/AndroidManifest.xml');

test('thin host pins the official AGP/Gradle pair and explicit Android toolchain', () => {
  assert.match(root, /id\("com.android.application"\) version "8\.13\.0"/);
  assert.match(root, /https:\/\/developer.android.com\/build\/releases\/agp-8-13-0-release-notes/);
  assert.match(settings, /check\(gradle.gradleVersion == "8\.13"\)/);
  assert.match(settings, /include\(":app"\)/);
  for (const pin of ['compileSdk = 36', 'targetSdk = 36', 'minSdk = 29',
    'buildToolsVersion = "36.1.0"', 'ndkVersion = "28.2.13676358"']) assert.ok(app.includes(pin), pin);
  assert.match(properties, /android.builder.sdkDownload=false/);
});

test('NativeActivity metadata matches the generated library and shared runtime namespace', () => {
  assert.match(manifest, /android:name="android.app.NativeActivity"/);
  assert.match(manifest, /android:name="android.app.lib_name" android:value="air_native"/);
  assert.match(app, /\$airAndroidAbi\/libair_native\.so/);
  assert.match(app, /dir\("air-runtime"\)/);
  assert.match(app, /resolve\("manifest.json"\)/);
  assert.match(read('native/src/platform/android_assets.rs'), /format!\("air-runtime\/\{relative\}"\)/);
});

test('manifest is code-free, permission-free, Vulkan 1.1 required and launchable', () => {
  assert.match(manifest, /android:hasCode="false"/);
  assert.doesNotMatch(manifest, /uses-permission|WebView|INTERNET|EXTERNAL_STORAGE/i);
  assert.doesNotMatch(app, /externalNativeBuild|WebView/);
  const implCount = (app.match(/implementation\(/g) ?? []).length;
  assert.ok(implCount === 0 || implCount === 1, 'at most one Gradle implementation coordinate');
  assert.match(app, /java.setSrcDirs\(emptyList<String>\(\)\)/);
  assert.match(manifest, /android.hardware.vulkan.version"\s+android:version="0x00401000" android:required="true"/);
  for (const value of ['android:exported="true"', 'android:configChanges=',
    'android.intent.action.MAIN', 'android.intent.category.LAUNCHER', 'Theme.Material.NoActionBar']) {
    assert.ok(manifest.includes(value), value);
  }
});

test('debug-only airAndroidOpenXrProbe forwards --openxr-probe and validates native-build-report', () => {
  assert.match(app, /gradleProperty\("airAndroidOpenXrProbe"\)/);
  assert.match(app, /null, "0" -> false/);
  assert.match(app, /"1" -> true/);
  assert.match(app, /airAndroidOpenXrProbe must be 0 or 1/);
  assert.match(app, /airAndroidOpenXrProbe is debug-only/);
  assert.match(app, /if \(airAndroidOpenXrProbe\) builderArgs \+= "--openxr-probe"/);
  assert.match(app, /native-build-report\.json/);
  assert.match(app, /report\["openXrProbe"\] == airAndroidOpenXrProbe/);
});

test('OpenXR probe or gameplay pins Khronos openxr_loader_for_android 1.1.65 AAR only', () => {
  assert.match(app, /dependencies \{/);
  assert.match(
    app,
    /if \(airAndroidOpenXrProbe \|\| airAndroidOpenXrGameplay\) \{\s+implementation\("org\.khronos\.openxr:openxr_loader_for_android:1\.1\.65"\)/,
  );
  assert.doesNotMatch(app, /openxr_loader_for_android:(?!1\.1\.65)/);
});

test('debug-only airAndroidFrameProfile forwards --frame-profile and validates native-build-report', () => {
  assert.match(app, /gradleProperty\("airAndroidFrameProfile"\)/);
  assert.match(app, /null, "0" -> false/);
  assert.match(app, /airAndroidFrameProfile must be 0 or 1/);
  assert.match(app, /airAndroidFrameProfile is debug-only/);
  assert.match(app, /if \(airAndroidFrameProfile\) builderArgs \+= "--frame-profile"/);
  assert.match(app, /report\["frameProfile"\] == airAndroidFrameProfile/);
  const profile = read('native/src/gfx/frame_profile.rs');
  const transport = read('native/src/gfx/pro_transport.rs');
  assert.match(profile, /feature = "android-frame-profile"/);
  assert.match(profile, /cfg!\(target_os = "android"\)/);
  assert.match(profile, /android_glass_stage_timestamps_active/);
  assert.match(profile, /glass_stage_timestamps_env_active/);
  assert.match(profile, /inside_pass_timestamps_admitted/);
  assert.match(profile, /stage sums disabled/);
  assert.match(transport, /glass_stage_attribution_ready/);
  assert.match(transport, /super::super::frame_profile::glass_stage_slot/);
  assert.doesNotMatch(profile, /debug_assertions/);
});

test('android glass stage sums use compile-time frame profile without shell env or new Cargo flags', () => {
  const profile = read('native/src/gfx/frame_profile.rs');
  assert.match(profile, /NativeActivity does not inherit adb shell env/);
  assert.match(profile, /if cfg!\(target_os = "android"\)/);
  assert.match(profile, /feature = "android-frame-profile"/);
  assert.doesNotMatch(profile, /android-frame-profile-glass/);
  assert.match(
    profile,
    /detail_enabled,\s*\n\s*details:/,
  );
});

test('debug-only airAndroidOpenXrGameplay forwards --openxr-gameplay and validates native-build-report', () => {
  assert.match(app, /gradleProperty\("airAndroidOpenXrGameplay"\)/);
  assert.match(app, /airAndroidOpenXrGameplay must be 0 or 1/);
  assert.match(app, /airAndroidOpenXrProbe and airAndroidOpenXrGameplay are mutually exclusive/);
  assert.match(app, /airAndroidOpenXrGameplay is debug-only/);
  assert.match(app, /if \(airAndroidOpenXrGameplay\) builderArgs \+= "--openxr-gameplay"/);
  assert.match(app, /report\["openXrGameplay"\] == airAndroidOpenXrGameplay/);
});

test('android frame-profile builder token and stale-feature gate', () => {
  const builder = read('tools/build-android-native.mjs');
  assert.match(builder, /android-frame-profile/);
  assert.match(builder, /frameProfile/);
  assert.match(builder, /Refusing stale frame-profile library/);
  assert.match(builder, /'--frame-profile'/);
});

test('only the two supported ABIs can reach the coordinator Node builder', () => {
  assert.match(app, /gradleProperty\("airAndroidAbi"\).orElse\("arm64-v8a"\)/);
  assert.match(app, /require\(airAndroidAbi in setOf\("arm64-v8a", "x86_64"\)\)/);
  assert.match(app, /ndk \{ abiFilters \+= airAndroidAbi \}/);
  assert.match(app, /tasks.register<Exec>\("buildAirAndroidNative"\)/);
  assert.match(app, /"node", rootProject.file\("\.\.\/\.\.\/tools\/build-android-native.mjs"\).absolutePath/);
  assert.match(app, /"--output", ownedPayload.get\(\).asFile.absolutePath,\s+"--abi", airAndroidAbi/);
});

test('serial preBuild consumes only task-generated outputs and always invokes builder', () => {
  assert.match(properties, /org.gradle.parallel=false/);
  assert.match(properties, /org.gradle.workers.max=1/);
  assert.match(app, /tasks.named\("preBuild"\) \{\s+dependsOn\(buildAirAndroidNative\)/);
  assert.match(app, /val ownedPayload = generatedHost.map \{ it.dir\("payload"\) \}/);
  assert.ok(app.includes('outputs.dir(generatedHost)'));
  for (const [source, output] of [['jniLibs', 'generatedJni'], ['assets', 'generatedAssets']]) {
    assert.ok(!app.includes(`outputs.dir(${output})`));
    assert.ok(app.includes(`${source}.setSrcDirs(listOf(buildAirAndroidNative.map { ${output}.get().asFile }))`));
  }
  assert.match(app, /outputs.upToDateWhen \{ false \}/);
  assert.match(app, /outputs.cacheIf \{ false \}/);
  assert.doesNotMatch(app, /onlyIf|signingConfigs|System.getenv|src\/main\/jniLibs/);
  assert.match(app, /withBuildType\("release"\)\) \{ it.enable = false \}/);
});

test('task fails closed for missing library, manifest or manifest-listed assets', () => {
  assert.match(app, /doLast \{/);
  assert.match(app, /check\(library.isFile && library.length\(\) > 0\)/);
  assert.match(app, /check\(manifest.isFile\)/);
  assert.match(app, /check\(files.isNotEmpty\(\)\)/);
  assert.match(app, /files.forEach \{ entry ->/);
  assert.match(app, /asset.toPath\(\).startsWith\(runtime.toPath\(\)\) && asset.isFile/);
  assert.match(app, /Missing or escaping packaged asset/);
});
