import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Historical mobile-XR alias in Cargo (`xr = [...]`). Not Windows desktop openxr-* features. */
export function cargoHasLegacyMobileXrFeature(cargo) {
  return /^xr\s*=\s*\[/m.test(cargo);
}

/** Opt-in Windows OpenXR feature flags in Cargo (desktop VR scaffolding, not mobile XR). */
export function cargoHasWindowsOpenXrFeatures(cargo) {
  return /^openxr-frame\s*=/m.test(cargo) && /^openxr-vulkan\s*=/m.test(cargo);
}

export function sourceReadiness(base = root) {
  const cargo = readFileSync(join(base, 'native/Cargo.toml'), 'utf8');
  const libraryPath = join(base, 'native/src/lib.rs');
  const library = existsSync(libraryPath) ? readFileSync(libraryPath, 'utf8') : '';
  const iosMainPath = join(base, 'platform/ios/main.m');
  const iosMain = existsSync(iosMainPath) ? readFileSync(iosMainPath, 'utf8') : '';
  const iosProject = existsSync(join(base, 'platform/ios/Ground.xcodeproj/project.pbxproj'));
  const iosRustEntrypoint = library.includes('fn air_ios_main(')
    && library.includes('RawWindowHandle::UiKit');
  const iosHostSource = iosProject
    && iosMain.includes('air_ios_main')
    && iosRustEntrypoint;
  return {
    sharedNativeLibrary: /\[lib\][\s\S]*?name\s*=\s*"air_native"/.test(cargo)
      && library.includes('fn run_event_loop('),
    androidRustEntrypoint: library.includes('pub fn android_main(')
      && library.includes('.with_android_app(app)'),
    androidProject: existsSync(join(base, 'platform/android/settings.gradle.kts')),
    iosProject,
    iosHostSource,
    // Schema v1 name kept: false means no legacy mobile-XR Cargo alias (not install/runtime XR).
    openXrFeature: cargoHasLegacyMobileXrFeature(cargo),
    openXrWindowsFeatures: cargoHasWindowsOpenXrFeatures(cargo),
    nativeMobileAccepted: false,
    note: 'Source tree presence is not build, signing, device, desktop OpenXR runtime or performance acceptance.',
  };
}

function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
    maxBuffer: 1024 * 1024,
  });
  return { ok: result.status === 0, output: (result.stdout || result.stderr || result.error?.message || '').trim() };
}

export function collectEnvironment() {
  const sdkCandidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android/Sdk'),
    join(homedir(), 'Library/Android/sdk'), join(homedir(), 'Android/Sdk')].filter(Boolean);
  const sdk = sdkCandidates.find(existsSync);
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const adb = sdk && join(sdk, `platform-tools/adb${suffix}`);
  const emulator = sdk && join(sdk, `emulator/emulator${suffix}`);
  const source = sourceReadiness();
  return {
    schema: 'air-mobile-preflight-v1', platform: process.platform,
    source,
    android: {
      sdk: sdk || null,
      ndkVersions: sdk && existsSync(join(sdk, 'ndk')) ? readdirSync(join(sdk, 'ndk')) : [],
      adb: adb && existsSync(adb) ? run(adb, ['version']) : null,
      // adb version does not start a daemon, connect devices or install anything.
      avds: emulator && existsSync(emulator) ? run(emulator, ['-list-avds']) : null,
    },
    apple: process.platform === 'darwin' ? {
      xcode: run('xcodebuild', ['-version']),
      iosSdk: run('xcrun', ['--sdk', 'iphoneos', '--show-sdk-version']),
      simulatorSdk: run('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version']),
    } : { note: 'iOS signing/build/device validation requires a Mac with Xcode.' },
    rustTargets: run('rustup', ['target', 'list', '--installed']),
    installReady: false,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(collectEnvironment(), null, 2));
  // Fail closed: environment inventory is not an installable application.
  process.exitCode = 2;
}
