import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = relative => readFileSync(path.join(root, relative), 'utf8');

test('thin ObjC host mounts bundle air-runtime and attaches UIKit scene before GPU', () => {
  const main = source('platform/ios/main.m');
  const header = source('platform/ios/air_native.h');
  const plist = source('platform/ios/Info.plist');
  assert.match(main, /int main\(/);
  assert.match(main, /GroundSceneDelegate/);
  assert.match(main, /air_ios_attach_view/);
  assert.match(main, /air_ios_main\(\[root fileSystemRepresentation\], air_ios_attach_view\)/);
  assert.match(main, /air-runtime/);
  assert.doesNotMatch(main, /UIApplicationMain\(|WKWebView|SwiftUI/);
  assert.match(header, /int air_ios_main\(const char \*resource_root, void \(\*attach_view\)\(void \*\)\)/);
  assert.match(plist, /UIApplicationSceneManifest/);
  assert.match(plist, /UISceneDelegateClassName<\/key><string>GroundSceneDelegate/);
  assert.match(plist, /metal/);
});

test('Rust staticlib ABI installs packaged root and attaches UiKit view before GPU', () => {
  const cargo = source('native/Cargo.toml');
  const rust = source('native/src/lib.rs');
  const assets = source('native/src/platform/assets.rs');
  const jolt = source('native/vendor/joltc-sys/build.rs');
  assert.match(cargo, /crate-type = \["rlib", "cdylib", "staticlib"\]/);
  assert.match(rust, /#\[cfg\(target_os = "ios"\)\]\s*#\[no_mangle\]\s*pub unsafe extern "C" fn air_ios_main/);
  assert.match(rust, /install_packaged_root\(std::path::PathBuf::from\(root\)\)/);
  assert.match(rust, /IOS_ATTACH_VIEW/);
  assert.match(rust, /RawWindowHandle::UiKit/);
  assert.match(rust, /handle\.ui_view\.as_ptr\(\)/);
  assert.doesNotMatch(rust, /AIR_NATIVE_START_SCENE|frame.?gen|PostDof|Specular/i);
  assert.match(assets, /target_os = "android", target_os = "ios"/);
  assert.match(assets, /AssetRoot::packaged\(PACKAGED_ROOT\.get\(\)/);
  assert.match(jolt, /CARGO_CFG_TARGET_OS.*== Ok\("ios"\)/);
  assert.match(jolt, /"static="/);
  assert.match(jolt, /cargo:rustc-link-lib=\{kind\}Jolt/);
  assert.match(jolt, /cargo:rustc-link-lib=\{kind\}joltc/);
});

test('Xcode project links staticlib, stages shared inventory, and omits signing secrets', () => {
  const project = source('platform/ios/Ground.xcodeproj/project.pbxproj');
  const scheme = source('platform/ios/Ground.xcodeproj/xcshareddata/xcschemes/Ground.xcscheme');
  const build = source('platform/ios/build-rust.sh');
  const stage = source('platform/ios/stage-assets.mjs');
  const inventory = source('tools/native-runtime-asset-inventory.mjs');
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = "ru\.eye-studio\.ground"/);
  assert.match(project, /-lair_native/);
  assert.match(project, /build-rust\.sh/);
  assert.match(project, /payload\/air-runtime/);
  assert.doesNotMatch(project, /DEVELOPMENT_TEAM|PROVISIONING_PROFILE/);
  assert.match(scheme, /BlueprintName = "Ground"/);
  assert.match(build, /--features native-jolt/);
  assert.match(build, /aarch64-apple-ios/);
  assert.match(build, /aarch64-apple-ios-sim/);
  assert.match(build, /libair_native\.a/);
  assert.match(stage, /stageNativeRuntimeAssets/);
  assert.match(stage, /native-runtime-assets-package\.mjs/);
  assert.match(stage, /platform\/ios\/build/);
  assert.match(inventory, /Shared Windows\/Android\/iOS runtime inventory/);
});

test('desktop and Android callers stay on the shared App path without iOS-only require', () => {
  const rust = source('native/src/lib.rs');
  assert.match(rust, /#\[cfg\(not\(target_os = "android"\)\)\]\s*pub fn run\(/);
  assert.match(rust, /#\[cfg\(target_os = "android"\)\]\s*#\[no_mangle\]\s*pub fn android_main/);
  assert.match(rust, /platform::android_assets::prepare/);
  assert.match(rust, /run_event_loop\(event_loop\)/);
});
