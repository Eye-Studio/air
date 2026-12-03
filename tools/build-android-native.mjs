import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stageAndroidAssets } from './android-assets-package.mjs';
import { androidOrbitDerivativesModeFromEnv } from './native-runtime-assets-package.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
export const NDK_VERSION = '28.2.13676358';
export const ANDROID_API = 29;
const ABIS = { 'arm64-v8a': ['aarch64-linux-android', 183], x86_64: ['x86_64-linux-android', 62] };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = (root, candidate) => { const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative); };

export function androidCargoFeatureToken({ openXrProbe = false, openXrGameplay = false, frameProfile = false } = {}) {
  const features = ['native-jolt'];
  if (frameProfile) features.push('android-frame-profile');
  if (openXrGameplay) return `${features.join(',')},openxr-android-gameplay`;
  if (openXrProbe) return `${features.join(',')},openxr-android`;
  return features.join(',');
}

export function assertAndroidArtifactFeatures(features, { openXrProbe = false, openXrGameplay = false, frameProfile = false } = {}) {
  if (!features?.includes('native-jolt')) throw Error('Missing native-jolt on Android cdylib artifact');
  if (frameProfile) {
    if (!features?.includes('android-frame-profile')) {
      throw Error('Frame-profile build requires android-frame-profile on artifact');
    }
  } else if (features.includes('android-frame-profile')) {
    throw Error('Refusing stale frame-profile library without airAndroidFrameProfile=1');
  }
  if (openXrGameplay) {
    if (!features?.includes('openxr-android-gameplay')) {
      throw Error('OpenXR gameplay build requires openxr-android-gameplay on artifact');
    }
    return;
  }
  if (openXrProbe) {
    if (!features?.includes('openxr-android')) throw Error('OpenXR probe build requires openxr-android on artifact');
    if (features.includes('openxr-android-gameplay')) {
      throw Error('Refusing stale OpenXR-gameplay library without --openxr-gameplay');
    }
    return;
  }
  if (features.includes('openxr-android-gameplay')) {
    throw Error('Refusing stale OpenXR-gameplay library without --openxr-gameplay');
  }
  if (features.includes('openxr-android')) throw Error('Refusing stale OpenXR-probe library without --openxr-probe');
}

export function parseBuildAndroidNativeCliArgs(argv) {
  let openXrProbe = false;
  let openXrGameplay = false;
  let frameProfile = false;
  let orbitDerivativesMode;
  let orbitDerivativesDir;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--openxr-probe') openXrProbe = true;
    else if (token === '--openxr-gameplay') openXrGameplay = true;
    else if (token === '--frame-profile') frameProfile = true;
    else if (token === '--orbit-derivatives-dir') {
      if (orbitDerivativesDir !== undefined) throw Error('Duplicate --orbit-derivatives-dir');
      if (i + 1 >= argv.length) throw Error('Missing value for --orbit-derivatives-dir');
      const candidate = argv[++i];
      if (!path.isAbsolute(candidate)) throw Error('--orbit-derivatives-dir must be absolute');
      orbitDerivativesDir = candidate;
    } else if (token === '--orbit-derivatives-off') {
      orbitDerivativesMode = 'off';
    } else positional.push(token);
  }
  if (openXrProbe && openXrGameplay) {
    throw Error('Cannot combine --openxr-probe and --openxr-gameplay');
  }
  if (orbitDerivativesDir !== undefined && orbitDerivativesMode === 'off') {
    throw Error('Cannot combine --orbit-derivatives-off with --orbit-derivatives-dir');
  }
  if (positional.length !== 4 || positional[0] !== '--output' || positional[2] !== '--abi') {
    throw Error('Usage: node tools/build-android-native.mjs --output <generated-directory> --abi <arm64-v8a|x86_64> [--orbit-derivatives-dir <absolute-export-dir>] [--orbit-derivatives-off] [--openxr-probe|--openxr-gameplay] [--frame-profile]');
  }
  const envDerivativeDir = process.env.AIR_ANDROID_ORBIT_DERIVATIVES_DIR?.trim();
  if (envDerivativeDir) {
    if (orbitDerivativesDir !== undefined) throw Error('Cannot combine --orbit-derivatives-dir with AIR_ANDROID_ORBIT_DERIVATIVES_DIR');
    const candidate = envDerivativeDir;
    if (!path.isAbsolute(candidate)) throw Error('AIR_ANDROID_ORBIT_DERIVATIVES_DIR must be absolute');
    orbitDerivativesDir = candidate;
  }
  if (orbitDerivativesMode === undefined) {
    orbitDerivativesMode = androidOrbitDerivativesModeFromEnv();
  }
  if (orbitDerivativesDir !== undefined && orbitDerivativesMode === 'off') {
    throw Error('Cannot combine disabled Orbit derivatives with an export directory');
  }
  return {
    output: positional[1],
    abi: positional[3],
    openXrProbe,
    openXrGameplay,
    frameProfile,
    orbitDerivatives: { mode: orbitDerivativesMode, exportDir: orbitDerivativesDir },
  };
}

export function androidBuildPlan({ abi, ndkRoot, hostTag, inherited = {}, openXrProbe = false, openXrGameplay = false, frameProfile = false }) {
  if (!Object.hasOwn(ABIS, abi)) throw Error('Unsupported Android ABI');
  if (!['windows-x86_64', 'linux-x86_64', 'darwin-x86_64'].includes(hostTag)) throw Error('Unsupported NDK host');
  if (!path.isAbsolute(ndkRoot)) throw Error('NDK root must be absolute');
  if (inherited.RUSTFLAGS) throw Error('Use CARGO_ENCODED_RUSTFLAGS rather than ambiguous RUSTFLAGS');
  const [target, machine] = ABIS[abi];
  const toolchain = path.join(ndkRoot, 'toolchains/llvm/prebuilt', hostTag);
  const bin = path.join(toolchain, 'bin');
  const suffix = hostTag.startsWith('windows') ? '.exe' : '';
  const libraryDir = path.join(toolchain, 'sysroot/usr/lib', target);
  const env = { ...inherited, ANDROID_ABI: abi, ANDROID_PLATFORM: `android-${ANDROID_API}`,
    CMAKE_TOOLCHAIN_FILE: path.join(ndkRoot, 'build/cmake/android.toolchain.cmake'),
    CMAKE_GENERATOR: 'Ninja', CARGO_BUILD_JOBS: '2', CMAKE_BUILD_PARALLEL_LEVEL: '2',
    CC_SHELL_ESCAPED_FLAGS: '1',
    CARGO_ENCODED_RUSTFLAGS: [inherited.CARGO_ENCODED_RUSTFLAGS,
      '-Clink-arg=--target=' + target + ANDROID_API,
      '-Clink-arg=--sysroot=' + path.join(toolchain, 'sysroot'),
      '-Clink-arg=-Wl,-z,max-page-size=16384',
      '-Lnative=' + path.join(libraryDir, String(ANDROID_API)),
      '-Lnative=' + libraryDir].filter(Boolean).join('\x1f') };
  for (const key of Object.keys(env)) {
    if (key.startsWith('CMAKE_TOOLCHAIN_FILE_') || key.startsWith('CMAKE_GENERATOR_')
        || key.startsWith('CMAKE_MAKE_PROGRAM_') || ['TARGET_CMAKE_TOOLCHAIN_FILE',
          'TARGET_CMAKE_GENERATOR', 'TARGET_CMAKE_MAKE_PROGRAM'].includes(key)) delete env[key];
  }
  env[`CARGO_TARGET_${target.toUpperCase().replaceAll('-', '_')}_LINKER`] = path.join(bin, `clang${suffix}`);
  const compilerArgs = `--target=${target}${ANDROID_API} --sysroot="${path.join(toolchain, 'sysroot')}"`;
  for (const [name, value] of Object.entries({ CC: path.join(bin, `clang${suffix}`),
    CXX: path.join(bin, `clang++${suffix}`), AR: path.join(bin, `llvm-ar${suffix}`),
    CFLAGS: compilerArgs, CXXFLAGS: compilerArgs,
    BINDGEN_EXTRA_CLANG_ARGS: `${compilerArgs} -resource-dir="${path.join(toolchain, 'lib/clang/19')}"` })) {
    env[`${name}_${target.replaceAll('-', '_')}`] = value;
    env[`${name}_${target}`] = value;
  }
  return { abi, target, machine, bin, env, sharedCpp: path.join(libraryDir, 'libc++_shared.so'),
    cargoArgs: ['build', '--locked', '--offline', '--manifest-path', path.join(sourceRoot, 'native/Cargo.toml'),
      '--lib', '--release', '--features', androidCargoFeatureToken({ openXrProbe, openXrGameplay, frameProfile }), '--target', target, '--message-format=json'] };
}

export function assertAndroidElf(bytes, machine) {
  if (bytes.length < 64 || !bytes.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70]))
      || bytes[4] !== 2 || bytes[5] !== 1 || bytes.readUInt16LE(16) !== 3
      || bytes.readUInt16LE(18) !== machine) throw Error('Expected matching Android ELF64 shared library');
}

function execute(command, args, env) {
  const result = spawnSync(command, args, { cwd: sourceRoot, env, windowsHide: true,
    encoding: 'utf8', maxBuffer: 64 * 1024 ** 2, stdio: ['ignore', 'pipe', 'pipe'] });
  return { ...result, output: (result.stdout || '') + (result.stderr || '') };
}

export async function prepareAndroidOutput(output, workspace = sourceRoot) {
  workspace = await realpath(workspace); output = path.resolve(output);
  const permitted = ['platform/android/app/build', '.air-agents'].map(dir => path.join(workspace, dir));
  const base = permitted.find(root => inside(root, output));
  if (!base) throw Error('Generated output must be inside app/build or .air-agents');
  // Reject linked ancestors before creating anything, not only before cleanup.
  let cursor = workspace;
  for (const part of path.relative(workspace, output).split(path.sep)) {
    cursor = path.join(cursor, part);
    if (!existsSync(cursor)) break;
    const stat = await lstat(cursor);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('Linked/non-directory output ancestor');
  }
  const existed = existsSync(output);
  if (existed) {
    const markerPath = path.join(output, 'air-android-owner.json');
    const stat = await lstat(markerPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) throw Error('Invalid output ownership marker');
    const marker = JSON.parse(await readFile(markerPath, 'utf8'));
    if (marker.kind !== 'air-android-generated-v1') throw Error('Unowned output directory');
  } else {
    await mkdir(output, { recursive: true });
    await writeFile(path.join(output, 'air-android-owner.json'), JSON.stringify({ kind: 'air-android-generated-v1' }), { flag: 'wx' });
  }
  const actual = await realpath(output);
  if (!inside(await realpath(base), actual)) throw Error('Resolved output escaped generated root');
  return actual;
}

export async function buildAndroidNative({
  output,
  abi,
  openXrProbe = false,
  openXrGameplay = false,
  frameProfile = false,
  orbitDerivatives = undefined,
}) {
  orbitDerivatives ??= { mode: androidOrbitDerivativesModeFromEnv(), exportDir: undefined };
  output = path.resolve(output);
  if (!['platform/android/app/build', '.air-agents'].some(dir => inside(path.resolve(sourceRoot, dir), output))) {
    throw Error('Generated output must be inside app/build or .air-agents');
  }
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
    || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'Android/Sdk')
      : process.platform === 'darwin' ? path.join(process.env.HOME || '', 'Library/Android/sdk') : '');
  const ndkRoot = process.env.ANDROID_NDK_HOME || path.join(sdk, 'ndk', NDK_VERSION);
  const properties = await readFile(path.join(ndkRoot, 'source.properties'), 'utf8');
  if (!new RegExp(`^Pkg.Revision\\s*=\\s*${NDK_VERSION.replaceAll('.', '\\.')}\\s*$`, 'm').test(properties)) {
    throw Error(`Require NDK ${NDK_VERSION}`);
  }
  const hostTag = { win32: 'windows-x86_64', darwin: 'darwin-x86_64', linux: 'linux-x86_64' }[process.platform];
  const plan = androidBuildPlan({ abi, ndkRoot, hostTag, inherited: process.env, openXrProbe, openXrGameplay, frameProfile });
  for (const file of [plan.env.CMAKE_TOOLCHAIN_FILE, plan.sharedCpp]) await lstat(file);
  for (const name of ['cmake', 'ninja']) {
    if (execute(name, ['--version'], plan.env).status !== 0) throw Error(`${name} must be on the process PATH`);
  }
  if (!plan.env.LIBCLANG_PATH) throw Error('Set process LIBCLANG_PATH to the host libclang directory for Jolt bindgen');
  const actualOutput = await prepareAndroidOutput(output);
  // Any failed attempt must invalidate an earlier generation's success evidence.
  const reportPath = path.join(output, 'native-build-report.json');
  if (existsSync(reportPath)) {
    if (!(await lstat(reportPath)).isFile() || (await lstat(reportPath)).isSymbolicLink()) throw Error('Invalid prior build report');
    await rm(reportPath);
  }
  const profileNote = frameProfile ? ' + frame profile' : '';
  console.log(openXrGameplay
    ? `Building shared native Android game (${abi}, Jolt + OpenXR gameplay${profileNote}, two jobs)...`
    : openXrProbe
      ? `Building shared native Android game (${abi}, Jolt + OpenXR probe${profileNote}, two jobs)...`
      : frameProfile
        ? `Building shared native Android game (${abi}, Jolt + frame profile, two jobs)...`
        : `Building shared native Android game (${abi}, Jolt enabled, two jobs)...`);
  const result = execute('cargo', plan.cargoArgs, plan.env);
  await writeFile(path.join(output, 'cargo-build.log'), result.output);
  if (result.status !== 0) throw Error(`Android Cargo build failed; see ${path.join(output, 'cargo-build.log')}`);
  const messages = result.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  if (messages.filter(row => row.reason === 'build-finished').at(-1)?.success !== true) throw Error('Incomplete Cargo build');
  const artifact = messages.filter(row => row.reason === 'compiler-artifact' && row.target?.name === 'air_native'
    && row.profile?.opt_level === '3'
    && path.resolve(row.manifest_path) === path.resolve(sourceRoot, 'native/Cargo.toml')).at(-1);
  const library = artifact?.filenames?.find(file => path.basename(file) === 'libair_native.so');
  if (!library) throw Error('Missing actual Android cdylib artifact');
  assertAndroidArtifactFeatures(artifact.features, { openXrProbe, openXrGameplay, frameProfile });
  const generated = messages.filter(row => row.reason === 'build-script-executed'
    && row.package_id === artifact.package_id).at(-1)?.out_dir;
  if (!generated) throw Error('Missing matching generated game data');
  const bytes = await readFile(library); assertAndroidElf(bytes, plan.machine);
  const cpp = await readFile(plan.sharedCpp); assertAndroidElf(cpp, plan.machine);
  const incoming = await mkdtemp(path.join(output, '.incoming-'));
  const jni = path.join(incoming, 'jniLibs', abi); await mkdir(jni, { recursive: true });
  await copyFile(library, path.join(jni, 'libair_native.so'));
  await copyFile(plan.sharedCpp, path.join(jni, 'libc++_shared.so'));
  const rocket = JSON.parse(await readFile(path.join(generated, 'rocket-mission.json'), 'utf8'));
  const assets = await stageAndroidAssets({
    destination: path.join(incoming, 'apkAssets'),
    rocket,
    orbitDerivatives,
  });
  for (const name of ['jniLibs', 'apkAssets']) {
    const target = path.join(actualOutput, name);
    if (!inside(actualOutput, target)) throw Error('Generated target escaped output');
    if (existsSync(target)) {
      const meta = await lstat(target);
      if (!meta.isDirectory() || meta.isSymbolicLink()) throw Error('Refuse replacing linked/non-directory generated output');
      await rm(target, { recursive: true }); // Only tagged, checked generated children, never output/root.
    }
    await rename(path.join(incoming, name), target);
  }
  const orbitPack = assets.orbitWorldTextureDerivatives;
  const report = { schemaVersion: 1, kind: 'air-android-native-build', abi, target: plan.target,
    ndkVersion: NDK_VERSION, api: ANDROID_API, nativeJolt: true, openXrProbe, openXrGameplay, frameProfile,
    orbitDerivativesMode: orbitDerivatives.mode,
    orbitDerivativesExportDir: orbitDerivatives.exportDir ?? null,
    orbitWorldTextureDerivatives: orbitPack
      ? { packageRel: orbitPack.packageRel, delivery: orbitPack.delivery, files: orbitPack.files.length,
        totalBytes: orbitPack.totalBytes }
      : null,
    librarySha256: hash(bytes),
    cppSha256: hash(cpp), assetManifestSha256: assets.manifestSha256, assetFiles: assets.manifest.files.length,
    apkBuilt: false, publicationReady: false };
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const cli = parseBuildAndroidNativeCliArgs(process.argv.slice(2));
  console.log(JSON.stringify(await buildAndroidNative(cli), null, 2));
}
