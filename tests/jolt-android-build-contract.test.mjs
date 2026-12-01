import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../native/vendor/joltc-sys/build.rs', import.meta.url), 'utf8');
const build = source.slice(source.indexOf('fn build_joltc()'), source.indexOf('fn link()'));
const link = source.slice(source.indexOf('fn link()'), source.indexOf('/// Generate build flags'));
const android = build.slice(build.indexOf('if target_os == "android"'), build.indexOf('// Having IPO'));
const native = readFileSync(new URL('../native/build.rs', import.meta.url), 'utf8');
const bridge = native.slice(native.indexOf('fn build_jolt_player_settings('), native.indexOf('fn struct_location_count('));

test('MSVC exception flag follows Cargo target OS and environment, never Windows host cfg', () => {
  assert.match(build, /let target_os = env::var\("CARGO_CFG_TARGET_OS"\).unwrap\(\)/);
  assert.match(build, /let target_env = env::var\("CARGO_CFG_TARGET_ENV"\).unwrap_or_default\(\)/);
  assert.match(build, /if target_os == "windows" && target_env == "msvc" \{\s+config.cxxflag\("\/EHsc"\);\s+\}/);
  assert.doesNotMatch(source, /cfg!\(windows\)|cfg!\(target_os|env::consts::OS|env::consts::ARCH/);
  assert.equal((source.match(/\/EHsc/g) ?? []).length, 1);
});

test('Android defines PIC and shared C++ runtime before CMake build', () => {
  assert.ok(android.startsWith('if target_os == "android"'));
  for (const definition of ['config.define("CMAKE_POSITION_INDEPENDENT_CODE", "ON")',
    'config.define("ANDROID_STL", "c++_shared")', 'config.define("ANDROID_ABI", abi)',
    'config.define("ANDROID_PLATFORM", platform)']) {
    assert.ok(android.includes(definition), definition);
    assert.ok(build.indexOf(definition) < build.indexOf('config.build()'));
  }
  // The cmake crate itself imports target CMAKE_TOOLCHAIN_FILE before NDK detection.
  assert.doesNotMatch(build, /config\.(?:define|configure_arg)\([^\n]*CMAKE_TOOLCHAIN_FILE/);
});

test('Android ABI and platform use environment overrides with target architecture defaults', () => {
  assert.match(android, /env::var\("ANDROID_ABI"\).unwrap_or_else/);
  assert.match(android, /env::var\("CARGO_CFG_TARGET_ARCH"\).unwrap\(\).as_str\(\)/);
  for (const [arch, abi] of [['aarch64', 'arm64-v8a'], ['arm', 'armeabi-v7a'],
    ['x86_64', 'x86_64'], ['x86', 'x86']]) assert.ok(android.includes(`"${arch}" => "${abi}"`));
  assert.match(android, /arch => panic!\("Unsupported Android target architecture/);
  assert.match(android, /env::var\("ANDROID_PLATFORM"\).unwrap_or_else\(\|_\| "android-29".to_owned\(\)\)/);
  for (const variable of ['ANDROID_ABI', 'ANDROID_PLATFORM']) {
    assert.ok(android.includes(`cargo:rerun-if-env-changed=${variable}`));
  }
});

test('Android x86 targets disable only the inspected optional ISA options', () => {
  const branch = android.match(/if matches!\(env::var\("CARGO_CFG_TARGET_ARCH"\).unwrap\(\).as_str\(\), "x86" \| "x86_64"\) \{([^}]+)\}/);
  assert.ok(branch, 'x86 ISA policy must be inside the Android target branch');
  const cmake = readFileSync(new URL('../native/vendor/joltc-sys/JoltC/JoltPhysics/Build/CMakeLists.txt', import.meta.url), 'utf8');
  const options = ['USE_AVX', 'USE_AVX2', 'USE_AVX512', 'USE_F16C', 'USE_FMADD', 'USE_LZCNT', 'USE_TZCNT'];
  for (const option of options) {
    assert.ok(cmake.includes(`option(${option} `), `upstream option ${option}`);
    assert.ok(branch[1].includes(`config.define("${option}", "OFF")`));
    assert.equal(source.split(`config.define("${option}"`).length - 1, 1);
  }
  assert.equal((branch[1].match(/config.define\(/g) ?? []).length, options.length);
  assert.doesNotMatch(branch[1], /NEON|SSE|aarch64|arm64/);
});

test('Android alone links shared C++ while existing Jolt libraries and link path remain', () => {
  assert.match(link, /if env::var\("CARGO_CFG_TARGET_OS"\).as_deref\(\) == Ok\("android"\) \{\s+println!\("cargo:rustc-link-lib=c\+\+_shared"\);\s+\}/);
  assert.equal((source.match(/cargo:rustc-link-lib=c\+\+_shared/g) ?? []).length, 1);
  for (const library of ['Jolt', 'joltc']) {
    assert.ok(link.includes(`{kind}${library}`), library);
  }
  assert.match(build, /let mut dst = config.build\(\);/);
  assert.match(build, /dst.push\("lib"\)/);
  assert.match(build, /cargo:rustc-link-search=native=\{\}/);
});

test('only iOS static-bundles Jolt and joltc archives into the Rust staticlib', () => {
  assert.match(
    link,
    /let kind = if env::var\("CARGO_CFG_TARGET_OS"\)\.as_deref\(\) == Ok\("ios"\) \{\s+"static="\s+\} else \{\s+""\s+\};/,
  );
  assert.match(link, /println!\("cargo:rustc-link-lib=\{kind\}Jolt"\)/);
  assert.match(link, /println!\("cargo:rustc-link-lib=\{kind\}joltc"\)/);
  assert.equal((source.match(/"static="/g) ?? []).length, 1);
  assert.doesNotMatch(source, /CARGO_CFG_TARGET_OS.*== Ok\("android"\)[\s\S]*"static="/);
});

test('real physics build, feature ABI and binding generation remain enabled', () => {
  assert.match(source, /let flags = build_flags\(\);\s+build_joltc\(\);\s+link\(\);\s+generate_bindings\(&flags\).unwrap\(\);/);
  assert.match(build, /cmake::Config::new\("JoltC"\)/);
  assert.match(build, /config.profile\("Release"\)/);
  for (const flag of ['INTERPROCEDURAL_OPTIMIZATION=OFF', 'DOUBLE_PRECISION=ON', 'OBJECT_LAYER_BITS=32']) {
    assert.ok(build.includes(`config.configure_arg("-D${flag}")`));
  }
  for (const flag of ['JPH_DEBUG_RENDERER', 'JPC_DOUBLE_PRECISION', 'JPH_DOUBLE_PRECISION',
    'JPC_OBJECT_LAYER_BITS', 'JPH_OBJECT_LAYER_BITS']) assert.ok(source.includes(`"${flag}"`));
  assert.match(source, /header\("JoltC\/JoltC\/JoltC.h"\)/);
  assert.match(source, /allowlist_item\("JPC_\.\*"\)/);
  assert.doesNotMatch(android, /return|DOUBLE_PRECISION|OBJECT_LAYER|DEBUG_RENDERER|DISABLE|BUILD_JOLT.*OFF/);
});

test('bridge uses only pinned vendored headers with no registry fallback', () => {
  assert.match(bridge, /let jolt_headers = manifest.join\("vendor\/joltc-sys\/JoltC\/JoltPhysics"\)/);
  assert.match(bridge, /assert!\(\s+jolt_headers.join\("Jolt\/Physics\/PhysicsSystem.h"\).is_file\(\)/);
  assert.match(bridge, /\.include\(&jolt_headers\)/);
  assert.match(bridge, /cargo:rerun-if-changed=\{\}.*jolt_headers.join\("Jolt"\).display\(\)/);
  assert.ok(bridge.includes('cargo:rerun-if-changed=vendor/joltc-sys/build.rs'));
  assert.doesNotMatch(bridge, /CARGO_HOME|USERPROFILE|registry|read_dir|roots\[/);
});

test('Android x86_64 bridge retains SSE baseline without optional Jolt ISA macros or flags', () => {
  const start = bridge.indexOf('if env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64")');
  assert.ok(start >= 0, 'ISA branch remains x86_64-only, leaving ARM unchanged');
  const isa = bridge.slice(start);
  assert.match(isa, /if env::var\("CARGO_CFG_TARGET_OS"\).as_deref\(\) == Ok\("android"\)/);
  const baseline = isa.slice(0, isa.indexOf('} else {'));
  assert.deepEqual([...baseline.matchAll(/\.define\("([^"]+)"/g)].map(match => match[1]),
    ['JPH_USE_SSE4_1', 'JPH_USE_SSE4_2']);
  assert.deepEqual([...baseline.matchAll(/\.flag\("([^"]+)"/g)].map(match => match[1]),
    ['-msse4.1', '-msse4.2']);
  assert.doesNotMatch(baseline, /NEON|\.define\("JPH_USE_(AVX|F16C|FMADD|LZCNT|TZCNT)/);
  for (const option of ['AVX', 'AVX2', 'AVX512', 'F16C', 'FMADD', 'LZCNT', 'TZCNT']) {
    assert.ok(android.includes(`config.define("USE_${option}", "OFF")`));
  }
});

test('non-Android x86_64 bridge preserves desktop macros and MSVC/other compiler flags', () => {
  const desktop = bridge.slice(bridge.indexOf('} else {', bridge.indexOf('Ok("android")')),
    bridge.indexOf('build.compile("air_jolt_player_settings")'));
  assert.match(desktop, /for flag in \[\s+"AVX2", "AVX", "SSE4_1", "SSE4_2", "LZCNT", "TZCNT", "F16C", "FMADD",\s+\]/);
  assert.ok(desktop.includes('build.define(&format!("JPH_USE_{flag}"), None)'));
  assert.match(desktop, /if target.ends_with\("windows-msvc"\) \{\s+build.flag\("\/arch:AVX2"\);\s+\} else \{/);
  assert.deepEqual([...desktop.matchAll(/\.flag\("([^"]+)"/g)].map(match => match[1]),
    ['/arch:AVX2', '-mavx2', '-mfma', '-mf16c', '-mlzcnt', '-mbmi']);
  assert.ok(bridge.includes('build.compile("air_jolt_player_settings")'));
});
