import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stageNativeRuntimeAssets } from './native-runtime-assets-package.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const inside = (base, value) => {
  const relative = path.relative(base, value);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
};

export function iosBuildPlan(env, sourceRoot = root) {
  const target = { iphoneos: 'aarch64-apple-ios', iphonesimulator: 'aarch64-apple-ios-sim' }[env.PLATFORM_NAME];
  if (!target || env.ARCHS?.trim() !== 'arm64' || env.IPHONEOS_DEPLOYMENT_TARGET !== '16.0') {
    throw Error('iOS host requires device/Apple-Silicon simulator, arm64, deployment target16.0');
  }
  for (const key of ['SDKROOT', 'DERIVED_FILE_DIR', 'TARGET_BUILD_DIR']) {
    if (typeof env[key] !== 'string' || !path.isAbsolute(env[key]) || /[\x00-\x1f\]"]/.test(env[key])) throw Error(`Absolute safe Xcode ${key} required`);
  }
  if (env.UNLOCALIZED_RESOURCES_FOLDER_PATH !== 'AirGround.app') throw Error('Expected Xcode AirGround.app resource directory');
  if (env.RUSTFLAGS || env.CARGO_ENCODED_RUSTFLAGS) throw Error('Inherited Rust flags require explicit review for iOS');
  const output = path.join(env.DERIVED_FILE_DIR, 'air-native');
  return {
    target, sdk: env.PLATFORM_NAME, sdkRoot: env.SDKROOT, output,
    bundle: path.join(env.TARGET_BUILD_DIR, 'AirGround.app'),
    cargoArgs: ['rustc', '--locked', '--manifest-path', path.join(sourceRoot, 'native/Cargo.toml'),
      '--lib', '--crate-type', 'staticlib', '--release', '--features', 'native-jolt',
      '--target', target, '--message-format=json'],
    toolchain: `set(CMAKE_SYSTEM_NAME iOS)\nset(CMAKE_OSX_SYSROOT [[${env.SDKROOT}]])\nset(CMAKE_OSX_ARCHITECTURES arm64)\nset(CMAKE_OSX_DEPLOYMENT_TARGET 16.0)\nset(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)\n`,
  };
}

async function unlinkedDirectory(directory) {
  directory = path.resolve(directory);
  let cursor = path.parse(directory).root;
  for (const part of directory.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    if (existsSync(cursor)) {
      const stat = await lstat(cursor);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Linked/non-directory Xcode output ancestor');
    } else await mkdir(cursor);
  }
  if (await realpath(directory) !== directory) throw Error('Xcode output changed during preparation');
  return directory;
}

function execute(command, args, env) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8', windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 ** 2 });
  if (result.error) throw result.error;
  return result;
}

export function iosCompilerEnvironment(env, plan, { toolchainPath, clang, clangxx }) {
  const buildEnv = { ...env };
  for (const key of Object.keys(buildEnv)) {
    if (/^(CC|CXX|AR|CFLAGS|CXXFLAGS|CPPFLAGS|BINDGEN_EXTRA_CLANG_ARGS)(_|$)/.test(key)
      || /^(HOST|TARGET)_(CC|CXX|AR|CFLAGS|CXXFLAGS|CPPFLAGS)$/.test(key)
      || /^CMAKE_(TOOLCHAIN_FILE|GENERATOR|MAKE_PROGRAM)(_|$)/.test(key)
      || /^TARGET_CMAKE_(TOOLCHAIN_FILE|GENERATOR|MAKE_PROGRAM)$/.test(key)) delete buildEnv[key];
  }
  Object.assign(buildEnv, { SDKROOT: plan.sdkRoot, CMAKE_GENERATOR: 'Ninja',
    CMAKE_TOOLCHAIN_FILE: toolchainPath, CARGO_TARGET_DIR: path.join(plan.output, 'cargo'),
    CARGO_BUILD_JOBS: '2', CMAKE_BUILD_PARALLEL_LEVEL: '2', CC_SHELL_ESCAPED_FLAGS: '1' });
  const clangTriple = plan.sdk === 'iphoneos' ? 'arm64-apple-ios16.0' : 'arm64-apple-ios16.0-simulator';
  for (const suffix of [plan.target, plan.target.replaceAll('-', '_')]) {
    buildEnv[`CC_${suffix}`] = clang;
    buildEnv[`CXX_${suffix}`] = clangxx;
    buildEnv[`BINDGEN_EXTRA_CLANG_ARGS_${suffix}`] = `--target=${clangTriple} -isysroot "${plan.sdkRoot}"`;
  }
  return buildEnv;
}

export async function invalidateIosReport(directory) {
  const output = await unlinkedDirectory(directory);
  const reportPath = path.join(output, 'ios-build-report.json');
  if (existsSync(reportPath)) {
    const stat = await lstat(reportPath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Invalid prior iOS report');
    await rm(reportPath);
  }
  return { output, reportPath };
}

export async function buildIosNative(env = process.env) {
  if (process.platform !== 'darwin') throw Error('Actual iOS compilation requires macOS with Xcode; no build performed');
  const plan = iosBuildPlan(env);
  const { output, reportPath } = await invalidateIosReport(plan.output);
  const sdk = execute('xcrun', ['--sdk', plan.sdk, '--show-sdk-path'], env);
  if (sdk.status !== 0 || await realpath(sdk.stdout.trim()) !== await realpath(plan.sdkRoot)) throw Error('Xcode SDKROOT and xcrun SDK disagree');
  for (const command of ['cargo', 'cmake', 'ninja']) {
    if (execute(command, ['--version'], env).status !== 0) throw Error(`${command} required on Xcode script PATH`);
  }
  const installed = execute('rustup', ['target', 'list', '--installed'], env);
  if (installed.status !== 0 || !installed.stdout.split(/\r?\n/).includes(plan.target)) throw Error(`Install Rust target ${plan.target} first`);
  if (!env.LIBCLANG_PATH) throw Error('Set LIBCLANG_PATH to the host libclang directory for Jolt bindgen');
  const incoming = await mkdtemp(path.join(output, '.incoming-'));
  const toolchainPath = path.join(output, 'ios-toolchain.cmake');
  if (existsSync(toolchainPath)) {
    const stat = await lstat(toolchainPath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Invalid prior iOS toolchain');
  }
  if (!existsSync(toolchainPath) || await readFile(toolchainPath, 'utf8') !== plan.toolchain) {
    await writeFile(path.join(incoming, 'ios-toolchain.cmake'), plan.toolchain, { flag: 'wx' });
    await rename(path.join(incoming, 'ios-toolchain.cmake'), toolchainPath);
  }
  const compiler = execute('xcrun', ['--sdk', plan.sdk, '--find', 'clang'], env);
  const cppCompiler = execute('xcrun', ['--sdk', plan.sdk, '--find', 'clang++'], env);
  if (compiler.status !== 0 || cppCompiler.status !== 0) throw Error('Xcode Clang compilers unavailable');
  const buildEnv = iosCompilerEnvironment(env, plan, {
    toolchainPath, clang: compiler.stdout.trim(), clangxx: cppCompiler.stdout.trim() });
  const build = execute('cargo', plan.cargoArgs, buildEnv);
  await writeFile(path.join(incoming, 'cargo-build.log'), build.stdout + build.stderr);
  if (build.status !== 0) throw Error(`iOS Cargo build failed; see ${incoming}/cargo-build.log`);
  const messages = build.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  if (messages.filter(row => row.reason === 'build-finished').at(-1)?.success !== true) throw Error('Incomplete iOS Cargo build');
  const artifact = messages.filter(row => row.reason === 'compiler-artifact' && row.target?.name === 'air_native'
    && row.features?.includes('native-jolt') && row.profile?.opt_level === '3'
    && path.resolve(row.manifest_path) === path.join(root, 'native/Cargo.toml')).at(-1);
  const library = artifact?.filenames?.find(file => path.basename(file) === 'libair_native.a');
  const generated = messages.filter(row => row.reason === 'build-script-executed' && row.package_id === artifact?.package_id).at(-1)?.out_dir;
  if (!library || !generated) throw Error('Missing matching iOS static library/generated game data');
  const libraryBytes = await readFile(library);
  if (libraryBytes.subarray(0, 8).toString() !== '!<arch>\n') throw Error('Expected actual native static archive');
  const arch = execute('xcrun', ['lipo', '-archs', library], env);
  const symbols = execute('xcrun', ['nm', '-gU', library], env);
  if (arch.status !== 0 || arch.stdout.trim() !== 'arm64' || symbols.status !== 0
    || !/\b_air_ios_main\b/.test(symbols.stdout)) throw Error('iOS archive architecture/entry symbol verification failed');
  const rocket = JSON.parse(await readFile(path.join(generated, 'rocket-mission.json'), 'utf8'));
  const assets = await stageNativeRuntimeAssets({ destination: path.join(incoming, 'bundle'), rocket });
  const payload = path.join(incoming, 'bundle/air-runtime');
  await writeFile(path.join(payload, 'air-ios-owner.json'), '{"kind":"air-ios-bundle-assets-v1"}\n', { flag: 'wx' });
  const bundle = await unlinkedDirectory(plan.bundle);
  const destination = path.join(bundle, 'air-runtime');
  if (!inside(bundle, destination)) throw Error('iOS asset destination escaped bundle');
  if (existsSync(destination)) {
    const stat = await lstat(destination), ownerPath = path.join(destination, 'air-ios-owner.json');
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Refuse replacing linked iOS resources');
    const ownerStat = await lstat(ownerPath);
    if (!ownerStat.isFile() || ownerStat.isSymbolicLink() || ownerStat.size > 1024
      || JSON.parse(await readFile(ownerPath, 'utf8')).kind !== 'air-ios-bundle-assets-v1') throw Error('Unowned iOS resources');
    await rm(destination, { recursive: true });
  }
  // Cross-volume DerivedData layouts require copying, not rename across devices.
  await mkdir(destination);
  for (const file of ['air-ios-owner.json', ...assets.manifest.files.map(file => file.path), 'manifest.json']) {
    const target = path.join(destination, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(payload, file), target);
    const copied = await readFile(target), source = await readFile(path.join(payload, file));
    if (!copied.equals(source)) throw Error(`iOS asset copy changed: ${file}`);
  }
  const finalLibrary = path.join(output, 'libair_native.a');
  if (existsSync(finalLibrary) && ((await lstat(finalLibrary)).isSymbolicLink() || !(await lstat(finalLibrary)).isFile())) throw Error('Invalid prior iOS static library');
  await copyFile(library, path.join(incoming, 'libair_native.a'));
  await rename(path.join(incoming, 'libair_native.a'), finalLibrary);
  const report = { schemaVersion: 1, kind: 'air-ios-native-build', target: plan.target, nativeJolt: true,
    librarySha256: createHash('sha256').update(libraryBytes).digest('hex'),
    assetManifestSha256: assets.manifestSha256, assetFiles: assets.manifest.files.length,
    xcodeLinked: false, signed: false, installed: false, runtimeAccepted: false };
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  await rename(path.join(incoming, 'cargo-build.log'), path.join(output, 'cargo-build.log'));
  if (!inside(output, incoming) || !(await lstat(incoming)).isDirectory()
    || (await lstat(incoming)).isSymbolicLink()) throw Error('Unexpected iOS temporary output');
  await rm(incoming, { recursive: true });
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.slice(2).join(' ') !== '--xcode') throw Error('Run from the AirGround Xcode pre-build phase (--xcode)');
  console.log(JSON.stringify(await buildIosNative(), null, 2));
}
