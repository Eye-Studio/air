import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const desktop = read('../native/src/main.rs');
const library = read('../native/src/lib.rs');
const cargo = read('../native/Cargo.toml');
const count = (source, pattern) => [...source.matchAll(pattern)].length;
const section = (name) => {
  const heading = `[${name}]`;
  const start = cargo.indexOf(heading);
  assert.notEqual(start, -1, `missing Cargo section ${heading}`);
  return cargo.slice(start + heading.length).split(/^\s*\[/m)[0];
};

test('desktop host only invokes the shared native library', () => {
  assert.match(desktop, /^\s*fn main\(\)\s*\{\s*air_native::run\(\);\s*\}\s*$/);
  assert.doesNotMatch(desktop, /\b(?:mod|struct|impl|include|include_str|include_bytes)\b/);
});

test('library owns one App and one shared event loop, not platform game copies', () => {
  assert.equal(count(library, /\bstruct App\s*\{/g), 1);
  assert.equal(count(library, /\bimpl ApplicationHandler for App\s*\{/g), 1);
  assert.equal(count(library, /\bfn run_event_loop\s*\(/g), 1);
  const sharedLoop = library.match(
    /fn run_event_loop\(event_loop: EventLoop<\(\)>, launch: cli::NativeLaunchArgs\)\s*\{([\s\S]*?)^\}/m,
  )?.[1];
  assert.ok(sharedLoop, 'shared event loop body must exist');
  assert.equal(count(sharedLoop, /\bApp::new\(launch\.scene\)/g), 1);
  assert.equal(count(library, /\.run_app\(/g), 1);
  assert.match(
    library,
    /fn run_event_loop\(event_loop: EventLoop<\(\)>, launch: cli::NativeLaunchArgs\)\s*\{[\s\S]*?App::new\(launch\.scene\);[\s\S]*?event_loop\.run_app\(&mut app\)/,
  );
  for (const module of ['gfx', 'scene', 'physics', 'character', 'rocket']) {
    assert.equal(count(library, new RegExp(`^(?:pub )?mod ${module};`, 'gm')), 1);
  }
  const hosts = library.slice(library.indexOf('pub fn run()')).split(/#\[cfg\(test\)\]/)[0];
  assert.doesNotMatch(hosts, /\b(?:mod|struct|impl|include|include_str|include_bytes)\b|\.wgsl\b/);
  assert.doesNotMatch(library, /^mod\s+(?:android|desktop)_(?:scene|shaders?|game)\b/m);
});

test('desktop and Android entrypoints feed the same event loop implementation', () => {
  assert.match(
    library,
    /#\[cfg\(not\(target_os = "android"\)\)\]\s*pub fn run\(\)\s*\{[\s\S]*?parse_native_launch_args\([\s\S]*?run_event_loop\(\s*EventLoop::new\(\)\.expect\("[^"]*"\),\s*launch,\s*\);\s*\}/,
  );
  const android = library.match(/#\[cfg\(target_os = "android"\)\]\s*#\[no_mangle\]\s*pub fn android_main\(app: winit::platform::android::activity::AndroidApp\)\s*\{[\s\S]*?^\}/m)?.[0];
  assert.ok(android, 'one Android entrypoint');
  assert.match(android, /platform::android_assets::prepare\(&app\)\.expect\("[^"]*"\);\s*#\[cfg\(feature = "openxr-android-gameplay"\)\]/);
  assert.match(android, /match platform::android_openxr::run_android_openxr_gameplay_activity_host\(app\)\s*\{\s*Ok\(\(\)\) => return,\s*Err\(error\) => \{[\s\S]*?return;\s*\}/);
  assert.match(android, /#\[cfg\(all\(feature = "openxr-android", not\(feature = "openxr-android-gameplay"\)\)\)\]\s*\{[^{}]*platform::android_openxr::run_startup_hmd_diagnostic\(&app\);\s*\}/);
  assert.match(android, /#\[cfg\(not\(feature = "openxr-android-gameplay"\)\)\]\s*\{\s*let event_loop = EventLoop::builder\(\)\s*\.with_android_app\(app\)\s*\.build\(\)\s*\.expect\("[^"]*"\);\s*run_event_loop\(event_loop, cli::NativeLaunchArgs::default\(\)\);\s*\}\s*\}$/);
  assert.equal(count(android, /\brun_event_loop\(/g), 1);
  const ios = library.match(
    /#\[cfg\(target_os = "ios"\)\]\s*#\[no_mangle\]\s*pub unsafe extern "C" fn air_ios_main\([\s\S]*?^\}/m,
  )?.[0];
  assert.ok(ios, 'one iOS entrypoint');
  assert.match(
    ios,
    /let event_loop = EventLoop::new\(\)\.expect\("[^"]*"\);\s*run_event_loop\(event_loop, cli::NativeLaunchArgs::default\(\)\);\s*0/,
  );
  assert.equal(count(ios, /\brun_event_loop\(/g), 1);
  assert.doesNotMatch(
    library,
    /#\[cfg\(target_os = "ios"\)\][\s\S]*?run_event_loop\(event_loop\);/,
  );
  assert.equal(count(library, /\bfn android_main\s*\(/g), 1);
  assert.equal(count(library, /\bfn air_ios_main\s*\(/g), 1);
  assert.equal(count(library, /\brun_event_loop\(/g), 4);
  assert.doesNotMatch(library, /\bandroid_activity::/);
});

test('Cargo exposes the shared library and enables matching winit activity only on Android', () => {
  const lib = section('lib');
  assert.match(lib, /^name\s*=\s*"air_native"\s*$/m);
  assert.match(lib, /^crate-type\s*=\s*\["rlib",\s*"cdylib",\s*"staticlib"\]\s*$/m);
  const dependencies = section('dependencies');
  const version = dependencies.match(/^winit\s*=\s*"([^"]+)"\s*$/m)?.[1];
  assert.ok(version, 'shared winit version must be explicit');
  const android = section('target.\'cfg(target_os = "android")\'.dependencies');
  const activity = android.match(/^winit\s*=\s*\{\s*version\s*=\s*"([^"]+)",\s*features\s*=\s*\["android-native-activity"\]\s*\}\s*$/m);
  assert.ok(activity, 'Android target must enable winit native activity');
  assert.equal(activity[1], version);
  assert.equal(count(cargo, /"android-native-activity"/g), 1);
  assert.doesNotMatch(cargo, /^\s*android[-_]activity\s*=|package\s*=\s*"android-activity"|^\s*\[\s*[^\]\r\n]*android[-_]activity[^\]\r\n]*\]/m);
});

test('platform adapters reuse shared assets without app, renderer or shader copies', () => {
  const inspect = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) {
        assert.doesNotMatch(entry.name, /^(?:gfx|scene|shaders?|game)$/i);
        inspect(path);
        continue;
      }
      assert.doesNotMatch(entry.name, /\.wgsl$/i);
      if (!entry.name.endsWith('.rs')) continue;
      const source = readFileSync(path, 'utf8');
      assert.doesNotMatch(source, /\bstruct\s+(?:App|GpuRenderer|ProFrameGraph)\b|\bimpl\s+ApplicationHandler\b|\.run_app\s*\(/, path.href);
      assert.doesNotMatch(source, /\bmod\s+(?:gfx|scene|shaders?|game)\b|\binclude(?:_str|_bytes)?!\s*\(|\.wgsl\b/, path.href);
    }
  };
  inspect(new URL('../native/src/platform/', import.meta.url));
  const android = read('../native/src/platform/android_assets.rs');
  assert.match(android, /app\.asset_manager\(\)/);
  assert.match(android, /manager\.open\(&name\)/);
  assert.match(android, /super::packaged_assets::materialize\(/);
  assert.match(android, /super::assets::install_packaged_root\(root\)/);
});

test('windowed startup regression continues to inspect the shared implementation', () => {
  const windowed = read('./native-windowed-startup.test.mjs');
  assert.match(windowed, /new URL\(['"]\.\.\/native\/src\/lib\.rs['"],\s*import\.meta\.url\)/);
  assert.doesNotMatch(windowed, /native\/src\/main\.rs/);
});

test('native test launcher targets the library instead of the empty desktop binary', () => {
  const launcher = read('../native/tools/run-native.ps1');
  assert.match(launcher, /elseif \(\$TestOnly\) \{ \$cargoArgs \+= '--lib' \}/);
  assert.match(launcher, /elseif \(\$TestOnly\) \{\s*& cargo test @cargoArgs/);
});

test('standalone Jolt probe uses shared physics and its runner retains actual unit tests', () => {
  const probe = read('../native/src/bin/jolt-physics-probe.rs');
  assert.match(probe, /use air_native::physics::jolt;/);
  assert.doesNotMatch(probe, /#\[path\s*=|mod jolt;|mod ring_shell;/);
  assert.match(read('../native/tools/run-jolt-probe.ps1'), /--lib physics:: -- --nocapture/);
});
