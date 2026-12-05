import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertCanonicalIosBuildOutput,
  stageIosBuildAssets,
} from '../platform/ios/stage-assets.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = relative => readFileSync(path.join(root, relative), 'utf8');

/** Mirrors build-rust.sh cargo metadata target_directory resolution (offline fixtures). */
export function resolveIosCargoTargetDir(metadata) {
  const parsed = typeof metadata === 'string' ? JSON.parse(metadata) : metadata;
  if (typeof parsed.target_directory !== 'string' || !parsed.target_directory) {
    throw new Error('missing target_directory');
  }
  return parsed.target_directory;
}

export function iosStaticlibArtifactPath(targetDir, triple, profile = 'debug') {
  return path.join(targetDir, triple, profile, 'libair_native.a');
}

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
  const generator = source('platform/ios/generate-project.rb');
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = "ru\.eye-studio\.ground"/);
  assert.match(project, /-lair_native/);
  assert.match(project, /\/bin\/sh \\"\$\{PROJECT_DIR\}\/build-rust\.sh\\"/);
  assert.match(project, /payload\/air-runtime/);
  assert.doesNotMatch(project, /DEVELOPMENT_TEAM|PROVISIONING_PROFILE/);
  assert.match(generator, /\/bin\/sh "\$\{PROJECT_DIR\}\/build-rust\.sh"/);
  assert.match(scheme, /BlueprintName = "Ground"/);
  assert.match(build, /--features native-jolt/);
  assert.match(build, /aarch64-apple-ios/);
  assert.match(build, /aarch64-apple-ios-sim/);
  assert.match(build, /cargo metadata/);
  assert.match(build, /target_directory/);
  assert.match(build, /SDKROOT must be set/);
  assert.match(build, /-isysroot=\\"\$\{SDKROOT\}\\"/);
  assert.match(build, /\$\{TARGET_DIR\}\/\$\{TARGET\}\/\$\{PROFILE\}\/libair_native\.a/);
  assert.doesNotMatch(build, /cp "\$\{ROOT\}\/native\/target\//);
  assert.match(stage, /stageNativeRuntimeAssets/);
  assert.match(stage, /native-runtime-assets-package\.mjs/);
  assert.match(stage, /platform\/ios\/build/);
  assert.match(stage, /payload-backup|backedUp/);
  assert.match(stage, /build root alias rejected|Linked\/non-directory iOS build path/);
  assert.match(inventory, /Shared Windows\/Android\/iOS runtime inventory/);
});

test('desktop and Android callers stay on the shared App path without iOS-only require', () => {
  const rust = source('native/src/lib.rs');
  assert.match(rust, /#\[cfg\(not\(target_os = "android"\)\)\]\s*pub fn run\(/);
  assert.match(rust, /#\[cfg\(target_os = "android"\)\]\s*#\[no_mangle\]\s*pub fn android_main/);
  assert.match(rust, /platform::android_assets::prepare/);
  const ios = rust.match(
    /#\[cfg\(target_os = "ios"\)\]\s*#\[no_mangle\]\s*pub unsafe extern "C" fn air_ios_main\([\s\S]*?^\}/m,
  )?.[0];
  assert.ok(ios, 'iOS entrypoint');
  assert.match(ios, /run_event_loop\(event_loop, cli::NativeLaunchArgs::default\(\)\);/);
});

/** Small injected path store: dirs/files/symlinks without touching the real tree. */
function createFsFixture(buildRoot) {
  const nodes = new Map();
  const norm = value => path.resolve(value);
  const enoent = p => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  const ensure = (p, kind, extra = {}) => {
    nodes.set(norm(p), { kind, ...extra });
  };
  ensure(buildRoot, 'dir');
  let tempSerial = 0;

  const lstat = async p => {
    const node = nodes.get(norm(p));
    if (!node) throw enoent(p);
    return {
      isDirectory: () => node.kind === 'dir' || (node.kind === 'symlink' && node.dir),
      isFile: () => node.kind === 'file',
      isSymbolicLink: () => node.kind === 'symlink',
    };
  };

  const realpath = async p => {
    let cursor = norm(p);
    for (let i = 0; i < 8; i++) {
      const node = nodes.get(cursor);
      if (!node) throw enoent(cursor);
      if (node.kind !== 'symlink') return cursor;
      cursor = norm(node.target);
    }
    throw Error('Symlink loop');
  };

  const readFile = async p => {
    const node = nodes.get(norm(p));
    if (!node || node.kind !== 'file') throw enoent(p);
    return node.body;
  };

  const rename = async (from, to) => {
    from = norm(from); to = norm(to);
    const node = nodes.get(from);
    if (!node) throw enoent(from);
    if (nodes.has(to)) throw Object.assign(new Error(`EEXIST: ${to}`), { code: 'EEXIST' });
    if (typeof rename.failFrom === 'function' && rename.failFrom(from, to)) {
      throw Object.assign(new Error('injected rename failure'), { code: 'EPERM' });
    }
    const prefix = from + path.sep;
    const moving = [...nodes.entries()].filter(([key]) => key === from || key.startsWith(prefix));
    for (const [key] of moving) nodes.delete(key);
    for (const [key, value] of moving) {
      const next = key === from ? to : path.join(to, key.slice(prefix.length));
      nodes.set(next, value);
    }
  };

  const rm = async (target, { recursive = false } = {}) => {
    target = norm(target);
    const node = nodes.get(target);
    if (!node) return;
    if (node.kind === 'dir' && !recursive) throw Error('rmdir non-empty');
    const prefix = target + path.sep;
    for (const key of [...nodes.keys()]) {
      if (key === target || key.startsWith(prefix)) nodes.delete(key);
    }
  };

  const mkdtemp = async prefix => {
    const dir = norm(`${prefix}${tempSerial++}`);
    ensure(dir, 'dir');
    return dir;
  };

  return {
    buildRoot: norm(buildRoot),
    nodes,
    ensure,
    lstat,
    realpath,
    readFile,
    rename,
    rm,
    mkdtemp,
    seedPlatform(platform) {
      const out = path.join(buildRoot, platform);
      ensure(out, 'dir');
      ensure(path.join(out, 'rocket-mission.json'), 'file', {
        body: JSON.stringify({ fixture: platform }),
      });
      return out;
    },
  };
}

test('iOS payload publish succeeds with owned staging cleanup', async () => {
  const buildRoot = path.resolve('/air-fixture/platform/ios/build');
  const fs = createFsFixture(buildRoot);
  const output = fs.seedPlatform('iphoneos');
  const prior = path.join(output, 'payload');
  fs.ensure(prior, 'dir');
  fs.ensure(path.join(prior, 'old.txt'), 'file', { body: 'old' });

  const result = await stageIosBuildAssets(output, {
    buildRoot,
    stageAssets: async ({ destination }) => {
      fs.ensure(destination, 'dir');
      fs.ensure(path.join(destination, 'air-runtime'), 'dir');
      fs.ensure(path.join(destination, 'air-runtime', 'marker'), 'file', { body: 'new' });
    },
    readFile: fs.readFile,
    rename: fs.rename,
    rm: fs.rm,
    mkdtemp: fs.mkdtemp,
    lstat: fs.lstat,
    realpath: fs.realpath,
  });

  assert.equal(result.payload, prior);
  assert.equal(fs.nodes.get(path.join(prior, 'air-runtime', 'marker'))?.body, 'new');
  assert.equal(fs.nodes.has(path.join(prior, 'old.txt')), false);
  assert.equal([...fs.nodes.keys()].some(key => key.includes('.assets-')), false);
});

test('failed stage preserves prior payload and cleans owned staging only', async () => {
  const buildRoot = path.resolve('/air-fixture/platform/ios/build');
  const fs = createFsFixture(buildRoot);
  const output = fs.seedPlatform('iphonesimulator');
  const prior = path.join(output, 'payload');
  fs.ensure(prior, 'dir');
  fs.ensure(path.join(prior, 'keep.txt'), 'file', { body: 'keep' });

  await assert.rejects(() => stageIosBuildAssets(output, {
    buildRoot,
    stageAssets: async () => { throw Error('injected stage failure'); },
    readFile: fs.readFile,
    rename: fs.rename,
    rm: fs.rm,
    mkdtemp: fs.mkdtemp,
    lstat: fs.lstat,
    realpath: fs.realpath,
  }), /injected stage failure/);

  assert.equal(fs.nodes.get(path.join(prior, 'keep.txt'))?.body, 'keep');
  assert.equal([...fs.nodes.keys()].some(key => key.includes('.assets-')), false);
});

test('failed promotion restores backup payload', async () => {
  const buildRoot = path.resolve('/air-fixture/platform/ios/build');
  const fs = createFsFixture(buildRoot);
  const output = fs.seedPlatform('iphoneos');
  const prior = path.join(output, 'payload');
  fs.ensure(prior, 'dir');
  fs.ensure(path.join(prior, 'keep.txt'), 'file', { body: 'keep' });

  fs.rename.failFrom = (from, to) => path.basename(to) === 'payload' && path.basename(from) === 'payload';

  await assert.rejects(() => stageIosBuildAssets(output, {
    buildRoot,
    stageAssets: async ({ destination }) => {
      fs.ensure(destination, 'dir');
      fs.ensure(path.join(destination, 'fresh'), 'file', { body: 'fresh' });
    },
    readFile: fs.readFile,
    rename: fs.rename,
    rm: fs.rm,
    mkdtemp: fs.mkdtemp,
    lstat: fs.lstat,
    realpath: fs.realpath,
  }), /injected rename failure/);

  assert.equal(fs.nodes.get(path.join(prior, 'keep.txt'))?.body, 'keep');
  assert.equal(fs.nodes.has(path.join(prior, 'fresh')), false);
  assert.equal([...fs.nodes.keys()].some(key => key.includes('.assets-')), false);
});

test('build-rust copies staticlib from resolved Cargo target_directory', () => {
  const defaultMeta = { target_directory: path.join(root, 'native', 'target') };
  const overrideMeta = { target_directory: '/var/tmp/air-ios-cargo-target' };
  for (const [label, meta, triple] of [
    ['default config', defaultMeta, 'aarch64-apple-ios'],
    ['CARGO_TARGET_DIR override', overrideMeta, 'aarch64-apple-ios-sim'],
  ]) {
    const dir = resolveIosCargoTargetDir(meta);
    const artifact = iosStaticlibArtifactPath(dir, triple, 'release');
    assert.equal(dir, meta.target_directory, label);
    assert.match(artifact, /libair_native\.a$/);
    assert.ok(artifact.includes(triple), label);
  }
  assert.throws(() => resolveIosCargoTargetDir('{}'), /missing target_directory/);
});

test('fake cargo metadata fixtures cover device and simulator artifact paths', () => {
  const targetRoot = path.resolve('/fixture/native/target');
  const profiles = ['debug', 'release'];
  for (const platform of ['iphoneos', 'iphonesimulator']) {
    const triple = platform === 'iphoneos' ? 'aarch64-apple-ios' : 'aarch64-apple-ios-sim';
  for (const profile of profiles) {
      const artifact = iosStaticlibArtifactPath(targetRoot, triple, profile);
      assert.equal(
        artifact,
        path.join(targetRoot, triple, profile, 'libair_native.a'),
        `${platform}/${profile}`,
      );
    }
  }
});

test('README separates optional Ruby regeneration from normal xcodebuild', () => {
  const readme = source('platform/ios/README.md');
  assert.match(readme, /Build the checked-in project \(no Ruby\)/);
  assert.match(readme, /Optional: regenerate/);
  assert.match(readme, /platform=iOS Simulator/);
  assert.match(readme, /generic\/platform=iOS/);
  assert.doesNotMatch(readme, /gem install xcodeproj[\s\S]{0,120}npm ci --ignore-scripts/);
});

test('canonical isolation rejects symlink escapes and build-root aliases', async () => {
  const buildRoot = path.resolve('/air-fixture/platform/ios/build');
  const fs = createFsFixture(buildRoot);
  const linked = path.join(buildRoot, 'alias-platform');
  fs.ensure(linked, 'symlink', { target: '/outside/escape', dir: true });

  await assert.rejects(() => assertCanonicalIosBuildOutput(linked, {
    buildRoot, lstat: fs.lstat, realpath: fs.realpath,
  }), /Linked\/non-directory iOS build path/);

  const aliasedRoot = path.resolve('/air-fixture/platform/ios/build-alias');
  const aliasFs = createFsFixture(path.dirname(aliasedRoot));
  aliasFs.ensure(aliasedRoot, 'symlink', { target: buildRoot, dir: true });
  const nested = path.join(aliasedRoot, 'iphoneos');
  // Lexical path is not under canonical buildRoot.
  await assert.rejects(() => assertCanonicalIosBuildOutput(nested, {
    buildRoot, lstat: aliasFs.lstat, realpath: aliasFs.realpath,
  }), /Expected generated iOS build directory/);

  // Build root itself as a junction/symlink alias.
  const junctionRoot = path.resolve('/air-fixture/platform/ios/build');
  const junctionFs = createFsFixture(path.dirname(junctionRoot));
  junctionFs.nodes.set(junctionRoot, { kind: 'symlink', target: '/elsewhere', dir: true });
  await assert.rejects(() => assertCanonicalIosBuildOutput(path.join(junctionRoot, 'iphoneos'), {
    buildRoot: junctionRoot, lstat: junctionFs.lstat, realpath: junctionFs.realpath,
  }), /iOS build root alias rejected/);
});
