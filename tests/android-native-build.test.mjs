import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  androidBuildPlan, assertAndroidArtifactFeatures, assertAndroidElf, androidCargoFeatureToken,
  parseBuildAndroidNativeCliArgs, prepareAndroidOutput, NDK_VERSION, ANDROID_API,
} from '../tools/build-android-native.mjs';

test('native Android plan pins toolchain/API and builds full Jolt release library', () => {
  const plan = androidBuildPlan({ abi: 'arm64-v8a', ndkRoot: path.resolve('sdk/ndk', NDK_VERSION),
    hostTag: 'windows-x86_64', inherited: { CARGO_ENCODED_RUSTFLAGS: '-Cdebuginfo=1', KEEP: 'yes' } });
  assert.equal(ANDROID_API, 29); assert.equal(plan.machine, 183);
  assert.equal(plan.target, 'aarch64-linux-android'); assert.equal(plan.env.KEEP, 'yes');
  assert.equal(plan.env.CMAKE_GENERATOR, 'Ninja'); assert.equal(plan.env.CARGO_BUILD_JOBS, '2');
  assert.ok(plan.env.CARGO_ENCODED_RUSTFLAGS.startsWith('-Cdebuginfo=1\x1f'));
  assert.ok(plan.env.CARGO_ENCODED_RUSTFLAGS.includes('--target=aarch64-linux-android29'));
  assert.ok(plan.env.CARGO_ENCODED_RUSTFLAGS.includes('max-page-size=16384'));
  const searchPaths = plan.env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').filter(arg => arg.startsWith('-Lnative='));
  assert.equal(searchPaths[0], `${searchPaths[1]}${path.sep}29`);
  for (const flag of ['--locked', '--offline', '--lib', '--release', 'native-jolt']) assert.ok(plan.cargoArgs.includes(flag));
  assert.match(plan.sharedCpp, /libc\+\+_shared\.so$/);
});

test('default Android Cargo features stay native-jolt; probe and gameplay opt-ins are exact', () => {
  assert.equal(androidCargoFeatureToken({}), 'native-jolt');
  assert.equal(androidCargoFeatureToken({ openXrProbe: true }), 'native-jolt,openxr-android');
  assert.equal(androidCargoFeatureToken({ openXrGameplay: true }), 'native-jolt,openxr-android-gameplay');
  const defaultPlan = androidBuildPlan({ abi: 'arm64-v8a', ndkRoot: path.resolve('ndk'), hostTag: 'windows-x86_64' });
  const probePlan = androidBuildPlan({ abi: 'arm64-v8a', ndkRoot: path.resolve('ndk'), hostTag: 'windows-x86_64', openXrProbe: true });
  const gameplayPlan = androidBuildPlan({ abi: 'arm64-v8a', ndkRoot: path.resolve('ndk'), hostTag: 'windows-x86_64', openXrGameplay: true });
  assert.ok(defaultPlan.cargoArgs.includes('native-jolt'));
  assert.ok(!defaultPlan.cargoArgs.join(',').includes('openxr-android'));
  assert.ok(probePlan.cargoArgs.includes('native-jolt,openxr-android'));
  assert.ok(gameplayPlan.cargoArgs.includes('native-jolt,openxr-android-gameplay'));
  assert.throws(() => assertAndroidArtifactFeatures(['openxr-android'], { openXrProbe: true }));
  assert.throws(() => assertAndroidArtifactFeatures(['native-jolt', 'openxr-android'], {}));
  assert.throws(() => assertAndroidArtifactFeatures(['native-jolt', 'openxr-android-gameplay'], {}));
  assert.throws(() => assertAndroidArtifactFeatures(['native-jolt', 'openxr-android-gameplay'], { openXrProbe: true }));
  assert.doesNotThrow(() => assertAndroidArtifactFeatures(['native-jolt'], {}));
  assert.doesNotThrow(() => assertAndroidArtifactFeatures(['native-jolt', 'openxr-android'], { openXrProbe: true }));
  assert.doesNotThrow(() => assertAndroidArtifactFeatures(['native-jolt', 'openxr-android-gameplay'], { openXrGameplay: true }));
});

test('build-android-native CLI accepts optional OpenXR flags after fixed args', () => {
  const out = path.resolve('payload');
  const parsed = parseBuildAndroidNativeCliArgs(['--output', out, '--abi', 'x86_64', '--openxr-probe']);
  assert.equal(parsed.output, out);
  assert.equal(parsed.abi, 'x86_64');
  assert.equal(parsed.openXrProbe, true);
  assert.equal(parsed.openXrGameplay, false);
  const gameplay = parseBuildAndroidNativeCliArgs(['--output', out, '--abi', 'arm64-v8a', '--openxr-gameplay']);
  assert.equal(gameplay.openXrGameplay, true);
  assert.equal(gameplay.openXrProbe, false);
  const defaults = parseBuildAndroidNativeCliArgs(['--output', out, '--abi', 'arm64-v8a']);
  assert.equal(defaults.openXrProbe, false);
  assert.equal(defaults.openXrGameplay, false);
  assert.throws(() => parseBuildAndroidNativeCliArgs(['--output', out, '--abi', 'arm64-v8a', '--features', 'hack']));
  assert.throws(() => parseBuildAndroidNativeCliArgs(['--output', out, '--abi', 'arm64-v8a', '--openxr-probe', '--openxr-gameplay']));
});

test('emulator plan changes actual target, compiler/linker and machine, not gameplay feature set', () => {
  const plan = androidBuildPlan({ abi: 'x86_64', ndkRoot: path.resolve('sdk/ndk', NDK_VERSION), hostTag: 'linux-x86_64' });
  assert.equal(plan.machine, 62); assert.equal(plan.target, 'x86_64-linux-android');
  assert.match(plan.env.CC_x86_64_linux_android, /clang$/);
  assert.match(plan.env.CFLAGS_x86_64_linux_android, /x86_64-linux-android29/);
  assert.ok(plan.cargoArgs.includes('native-jolt'));
});

test('target-qualified compiler and CMake overrides cannot escape the pinned plan', () => {
  const plan = androidBuildPlan({ abi: 'x86_64', ndkRoot: path.resolve('ndk'), hostTag: 'windows-x86_64', inherited: {
    'CMAKE_TOOLCHAIN_FILE_x86_64-linux-android': 'wrong', TARGET_CMAKE_GENERATOR: 'wrong',
    'CC_x86_64-linux-android': 'wrong' } });
  assert.equal(plan.env['CMAKE_TOOLCHAIN_FILE_x86_64-linux-android'], undefined);
  assert.equal(plan.env.TARGET_CMAKE_GENERATOR, undefined);
  assert.equal(plan.env['CC_x86_64-linux-android'], plan.env.CC_x86_64_linux_android);
  assert.match(plan.env.BINDGEN_EXTRA_CLANG_ARGS_x86_64_linux_android, /resource-dir=.*clang[\\/]19/);
});

test('compiler paths with spaces use shell-escaped flags rather than literal quotes', () => {
  const plan = androidBuildPlan({ abi: 'x86_64', ndkRoot: path.resolve('Android SDK/ndk', NDK_VERSION),
    hostTag: 'windows-x86_64', inherited: { CC_SHELL_ESCAPED_FLAGS: '0' } });
  assert.equal(plan.env.CC_SHELL_ESCAPED_FLAGS, '1');
  assert.ok(plan.env.CFLAGS_x86_64_linux_android.includes('--sysroot="'));
  assert.ok(plan.env.CXXFLAGS_x86_64_linux_android.includes('Android SDK'));
});

test('generated output ownership rejects untagged directories and linked ancestors before writes', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'air-android-builder-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace'); await mkdir(workspace);
  const output = path.join(workspace, '.air-agents', 'generated');
  assert.equal(await prepareAndroidOutput(output, workspace), await prepareAndroidOutput(output, workspace));
  const unowned = path.join(workspace, '.air-agents', 'unowned'); await mkdir(unowned);
  await writeFile(path.join(unowned, 'keep.txt'), 'keep');
  await assert.rejects(prepareAndroidOutput(unowned, workspace));
  assert.equal(await readFile(path.join(unowned, 'keep.txt'), 'utf8'), 'keep');
  const outside = path.join(root, 'outside'); await mkdir(outside);
  const link = path.join(workspace, '.air-agents', 'link');
  await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(prepareAndroidOutput(path.join(link, 'not-created'), workspace), /ancestor/);
  await assert.rejects(readFile(path.join(outside, 'not-created', 'air-android-owner.json')));
});

test('unsupported ABI/host and ambiguous inherited flags reject before spawning', () => {
  const base = { abi: 'arm64-v8a', ndkRoot: path.resolve('ndk'), hostTag: 'windows-x86_64' };
  for (const change of [{ abi: 'arm' }, { hostTag: 'unknown' }, { ndkRoot: 'relative' }, { inherited: { RUSTFLAGS: '-C opt-level=0' } }]) {
    assert.throws(() => androidBuildPlan({ ...base, ...change }));
  }
});

test('ELF admission requires matching 64-bit little-endian shared library', () => {
  const bytes = Buffer.alloc(64); bytes.set([127, 69, 76, 70, 2, 1]); bytes.writeUInt16LE(3, 16); bytes.writeUInt16LE(183, 18);
  assert.doesNotThrow(() => assertAndroidElf(bytes, 183));
  assert.throws(() => assertAndroidElf(bytes, 62));
  for (const mutate of [b => b[4] = 1, b => b[5] = 2, b => b.writeUInt16LE(2, 16), b => b[0] = 0]) {
    const bad = Buffer.from(bytes); mutate(bad); assert.throws(() => assertAndroidElf(bad, 183));
  }
  assert.throws(() => assertAndroidElf(Buffer.alloc(0), 183));
});
