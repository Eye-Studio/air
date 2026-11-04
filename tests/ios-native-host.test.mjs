import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { iosBuildPlan, iosCompilerEnvironment, invalidateIosReport, buildIosNative } from '../tools/build-ios-native.mjs';

const root = path.resolve('tests-ios-fixture');
const env = { PLATFORM_NAME: 'iphoneos', ARCHS: 'arm64', IPHONEOS_DEPLOYMENT_TARGET: '16.0',
  SDKROOT: path.join(root, 'iPhoneOS.sdk'), DERIVED_FILE_DIR: path.join(root, 'DerivedSources'),
  TARGET_BUILD_DIR: path.join(root, 'Products'), UNLOCALIZED_RESOURCES_FOLDER_PATH: 'AirGround.app' };
const source = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('iOS build plans select a single exact ARM64 device/simulator SDK without changing environment', () => {
  const before = JSON.stringify(env);
  for (const [platform, target] of [['iphoneos','aarch64-apple-ios'], ['iphonesimulator','aarch64-apple-ios-sim']]) {
    const plan = iosBuildPlan({ ...env, PLATFORM_NAME: platform }, root);
    assert.equal(plan.target, target);
    assert.equal(plan.sdk, platform);
    assert.equal(plan.bundle, path.join(env.TARGET_BUILD_DIR, 'AirGround.app'));
    assert.equal(plan.output, path.join(env.DERIVED_FILE_DIR, 'air-native'));
    assert.ok(plan.cargoArgs.includes('--locked'));
    assert.ok(plan.cargoArgs.includes('native-jolt'));
    assert.equal(plan.cargoArgs[plan.cargoArgs.indexOf('--crate-type') + 1], 'staticlib');
    assert.match(plan.toolchain, /CMAKE_SYSTEM_NAME iOS/);
    assert.match(plan.toolchain, /CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY/);
    assert.equal(plan.cargoArgs.includes('--offline'), false, 'Mac clone may fetch locked dependencies');
  }
  assert.equal(JSON.stringify(env), before);
});

test('invalid targets, ambiguous flags and escaped Xcode output plans fail before execution', () => {
  for (const invalid of [{ PLATFORM_NAME:'macosx' }, { ARCHS:'arm64 x86_64' }, { ARCHS:'x86_64' },
    { IPHONEOS_DEPLOYMENT_TARGET:'15.0' }, { RUSTFLAGS:'-C target-cpu=native' },
    { CARGO_ENCODED_RUSTFLAGS:'-Copt-level=0' }, { UNLOCALIZED_RESOURCES_FOLDER_PATH:'../Other.app' },
    { TARGET_BUILD_DIR:'.' }, { SDKROOT:root + '\nset(HACK ON)' }, { SDKROOT:root + '"' },
    { DERIVED_FILE_DIR:root + ']]' }]) {
    assert.throws(() => iosBuildPlan({ ...env, ...invalid }), /requires|Expected|Inherited|Absolute/);
  }
});

test('non-Mac invocation does not pretend to compile, sign or install iOS', {skip:os.platform()==='darwin'}, async () => {
  await assert.rejects(buildIosNative(env), /requires macOS with Xcode; no build performed/);
});

test('all compiler override spellings are detached from the selected Xcode SDK toolchain', () => {
  const plan = iosBuildPlan(env), inherited = { ...env, CC:'wrong', TARGET_CC:'wrong', HOST_CXX:'wrong',
    'CC_aarch64-apple-ios':'wrong', CC_aarch64_apple_ios:'wrong', CFLAGS:'-march=native',
    'CXXFLAGS_aarch64-apple-ios':'wrong', BINDGEN_EXTRA_CLANG_ARGS:'wrong',
    CMAKE_TOOLCHAIN_FILE_aarch64_apple_ios:'wrong', TARGET_CMAKE_MAKE_PROGRAM:'wrong',
    CMAKE_MAKE_PROGRAM:'wrong', LIBCLANG_PATH:'preserved' };
  const before = JSON.stringify(inherited);
  const result = iosCompilerEnvironment(inherited, plan, { toolchainPath:'owned',clang:'selected-clang',clangxx:'selected-clang++' });
  for (const suffix of [plan.target,plan.target.replaceAll('-','_')]) {
    assert.equal(result[`CC_${suffix}`], 'selected-clang');
    assert.equal(result[`CXX_${suffix}`], 'selected-clang++');
    assert.match(result[`BINDGEN_EXTRA_CLANG_ARGS_${suffix}`], /arm64-apple-ios16\.0/);
  }
  for (const key of ['CC','TARGET_CC','HOST_CXX','CFLAGS','CXXFLAGS_aarch64-apple-ios',
    'BINDGEN_EXTRA_CLANG_ARGS','CMAKE_TOOLCHAIN_FILE_aarch64_apple_ios','TARGET_CMAKE_MAKE_PROGRAM','CMAKE_MAKE_PROGRAM']) {
    assert.equal(key in result, false, key);
  }
  assert.equal(result.LIBCLANG_PATH, 'preserved');
  assert.equal(result.CC_SHELL_ESCAPED_FLAGS, '1');
  assert.equal(JSON.stringify(inherited), before);
});

test('prior success report is invalidated before fallible tool and SDK preflight', async () => {
  const directory = await mkdtemp(path.join(await realpath(os.tmpdir()), 'air-ios-report-'));
  try {
    const report = path.join(directory, 'ios-build-report.json');
    await writeFile(report, '{"old":true}');
    await invalidateIosReport(directory);
    await assert.rejects(readFile(report), {code:'ENOENT'});
    const build = source('tools/build-ios-native.mjs');
    assert.ok(build.indexOf('await invalidateIosReport(plan.output)') < build.indexOf("execute('xcrun', ['--sdk', plan.sdk, '--show-sdk-path']"));
  } finally { await rm(directory, {recursive:true,force:true}); }
});

test('thin host calls Rust on main before UIKit and links shared source, not a second game', () => {
  const main = source('platform/ios/main.m'), header = source('platform/ios/air_native.h');
  assert.match(main, /int main\(/);
  assert.match(main, /air_ios_main\(\[root UTF8String\]\)/);
  assert.doesNotMatch(main, /UIApplicationMain\(|WKWebView|SwiftUI/);
  assert.match(header, /int air_ios_main\(const char \*resource_root\)/);
  const rust = source('native/src/lib.rs');
  assert.match(rust, /#\[cfg\(target_os = "ios"\)\]\s*#\[no_mangle\]\s*pub unsafe extern "C" fn air_ios_main/);
  assert.match(rust, /install_packaged_root\(std::path::PathBuf::from\(root\)\)\?;\s*run\(\)/);
  const mount = source('native/src/platform/assets.rs');
  assert.match(mount, /#\[cfg\(any\(target_os = "android", target_os = "ios"\)\)\]\s*\{[\s\S]*AssetRoot::packaged\(PACKAGED_ROOT.get\(\)/);
  const project = JSON.parse(source('platform/ios/project.json'));
  const target = project.targets.AirGround;
  assert.equal(target.platform, 'iOS');
  assert.match(target.preBuildScripts[0].script, /build-ios-native\.mjs" --xcode/);
  assert.equal(target.preBuildScripts[0].showEnvVars, false);
  assert.ok(target.dependencies.some(item => item.sdk === 'Metal.framework'));
  assert.equal('DEVELOPMENT_TEAM' in project.settings.base, false);
  assert.equal('PROVISIONING_PROFILE_SPECIFIER' in project.settings.base, false);
});
