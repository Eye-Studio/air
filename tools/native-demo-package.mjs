import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspectWindowsImports } from './windows-pe-dependencies.mjs';
import { classifyWindowsImports } from './windows-runtime-policy.mjs';
import { assetId, nativeRuntimeAssets } from './native-runtime-asset-inventory.mjs';
import {
  ORBIT_WORLD_TEXTURE_PINNED_REL,
  stageOrbitWorldTextureDerivatives,
} from './helpers/orbit-world-texture-derivative-package.mjs';
import {
  stageEarthSpawnImagery,
  verifyEarthSpawnImageryForPackage,
} from './helpers/earth-spawn-imagery-package.mjs';
import {
  assertBmngTilesLodStagingPathsDisjoint,
  assertBmngTilesLodSourceDir,
  BMNG_TILES_LOD_PACKAGE_REL,
  stageBmngTilesLodPack,
  verifyBmngTilesLodForDemoPackage,
} from './helpers/native-bmng-pyramid-stage.mjs';
import {
  assertDxcStagingPathsDisjoint,
  assertDxcRuntimeSourceDir,
  stageDxcRuntimePair,
  verifyDxcPairForDemoPackage,
} from './helpers/native-dxc-pair-stage.mjs';
import {
  OPENXR_LOADER_DLL_NAME,
  OPENXR_LOADER_LICENSE_PACKAGE_REL,
  assertOpenXrLoaderStagingPathsDisjoint,
  assertOpenXrVulkanCargoArtifact,
  stageOpenXrKhronosLoader,
  verifyOpenXrKhronosLoaderForDemoPackage,
} from './windows-openxr-loader-package.mjs';

export { assetId, nativeRuntimeAssets };
export {
  ORBIT_WORLD_TEXTURE_PINNED_REL,
  stageOrbitWorldTextureDerivatives,
} from './helpers/orbit-world-texture-derivative-package.mjs';
export {
  stageEarthSpawnImagery,
  verifyEarthSpawnImageryForPackage,
} from './helpers/earth-spawn-imagery-package.mjs';
export {
  assertBmngTilesLodStagingPathsDisjoint,
  absolutePathsOverlap,
  BMNG_TILES_LOD_PACKAGE_REL,
  packageMemberPath,
  stageBmngTilesLodPack,
  verifyBmngTilesLodForDemoPackage,
} from './helpers/native-bmng-pyramid-stage.mjs';
export {
  DXC_COMPILER_DLL,
  DXC_VALIDATOR_DLL,
  assertDxcStagingPathsDisjoint,
  assertWindowsX64Dll,
  verifyDxcPairForDemoPackage,
} from './helpers/native-dxc-pair-stage.mjs';
export {
  KHRONOS_OPENXR_LOADER_NUPKG_BASENAME,
  KHRONOS_OPENXR_LOADER_NUPKG_SHA256,
  KHRONOS_OPENXR_LOADER_ARCHIVE_MEMBER,
  OPENXR_LOADER_DLL_NAME,
  OPENXR_LOADER_LICENSE_PACKAGE_REL,
  assertOpenXrVulkanCargoArtifact,
  buildFixtureOpenXrLoaderNupkg,
  verifyKhronosOpenXrLoaderLicenseText,
} from './windows-openxr-loader-package.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
export function nativeReleaseArtifact(messages, manifestPath) {
  const finished = messages.filter(m => m.reason === 'build-finished').at(-1);
  if (finished?.success !== true) throw Error('Cargo report is incomplete or build failed');
  const artifacts = messages.filter(m => m.reason === 'compiler-artifact'
    && m.target?.name === 'gl-native' && m.target?.kind?.includes('bin') && m.executable);
  if (artifacts.length !== 1) throw Error('Expected one actual gl-native artifact');
  const artifact = artifacts[0];
  if (path.resolve(artifact.manifest_path) !== path.resolve(manifestPath)) throw Error('Cargo artifact belongs to another checkout');
  if (artifact.profile?.debug_assertions !== false || artifact.profile?.opt_level !== '3'
    || artifact.profile?.test !== false || !artifact.features?.includes('native-jolt')) {
    throw Error('Require optimized release game with native-jolt; debug/no-physics is not a demo');
  }
  const generated = messages.filter(m => m.reason === 'build-script-executed' && m.package_id === artifact.package_id).at(-1);
  if (!generated?.out_dir) throw Error('Cargo report lacks matching generated game-data directory');
  return { artifact, generated };
}

export function assertWindowsX64(bytes) {
  if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d) throw Error('Expected Windows PE executable');
  const pe = bytes.readUInt32LE(0x3c);
  if (pe > bytes.length - 26 || bytes.readUInt32LE(pe) !== 0x4550
    || bytes.readUInt16LE(pe + 4) !== 0x8664 || bytes.readUInt16LE(pe + 24) !== 0x20b) {
    throw Error('Expected Windows x64 PE32+ executable');
  }
}

export async function stageNativeDemo({
  cargoReport,
  destination,
  sourceRoot = root,
  requireStaticCrt = false,
  orbitDerivativesDir = undefined,
  orbitJpegOnly = false,
  earthSpawnImagery = false,
  bmngTilesLodDir = undefined,
  dxcRuntimeDir = undefined,
  openXrKhronosLoaderNupkg = undefined,
  openXrKhronosLoaderNupkgVerifyOptions = undefined,
  openXrKhronosLoaderLicense = undefined,
  openXrKhronosLoaderLicenseVerifyOptions = undefined,
}) {
  if (typeof requireStaticCrt !== 'boolean') throw Error('Static CRT requirement must be boolean');
  if (typeof orbitJpegOnly !== 'boolean') throw Error('orbitJpegOnly must be boolean');
  if (typeof earthSpawnImagery !== 'boolean') throw Error('earthSpawnImagery must be boolean');
  if (bmngTilesLodDir !== undefined
    && (typeof bmngTilesLodDir !== 'string' || !path.isAbsolute(bmngTilesLodDir))) {
    throw Error('bmngTilesLodDir must be an absolute path when provided');
  }
  if (dxcRuntimeDir !== undefined
    && (typeof dxcRuntimeDir !== 'string' || !path.isAbsolute(dxcRuntimeDir))) {
    throw Error('dxcRuntimeDir must be an absolute path when provided');
  }
  if (openXrKhronosLoaderNupkg !== undefined
    && (typeof openXrKhronosLoaderNupkg !== 'string' || !path.isAbsolute(openXrKhronosLoaderNupkg))) {
    throw Error('openXrKhronosLoaderNupkg must be an absolute path when provided');
  }
  if (openXrKhronosLoaderLicense !== undefined
    && (typeof openXrKhronosLoaderLicense !== 'string' || !path.isAbsolute(openXrKhronosLoaderLicense))) {
    throw Error('openXrKhronosLoaderLicense must be an absolute path when provided');
  }
  if (openXrKhronosLoaderLicense !== undefined && openXrKhronosLoaderNupkg === undefined) {
    throw Error('openxr khronos loader license requires --openxr-khronos-loader-nupkg');
  }
  if (orbitJpegOnly && orbitDerivativesDir !== undefined) {
    throw Error('orbitJpegOnly cannot combine with orbitDerivativesDir');
  }
  if (orbitDerivativesDir !== undefined
    && (typeof orbitDerivativesDir !== 'string' || !path.isAbsolute(orbitDerivativesDir))) {
    throw Error('orbitDerivativesDir must be an absolute path when provided');
  }
  sourceRoot = await realpath(sourceRoot);
  destination = path.resolve(destination);
  let bmngTilesLodResolved;
  let bmngTilesLodAdmitted;
  if (bmngTilesLodDir !== undefined) {
    bmngTilesLodResolved = await assertBmngTilesLodSourceDir(bmngTilesLodDir);
    assertBmngTilesLodStagingPathsDisjoint({
      packSourceDir: bmngTilesLodResolved,
      destination,
      extraRoots: [path.join(sourceRoot, BMNG_TILES_LOD_PACKAGE_REL)],
    });
    bmngTilesLodAdmitted = await verifyBmngTilesLodForDemoPackage(bmngTilesLodResolved);
  }
  let dxcRuntimeResolved;
  let dxcRuntimeAdmitted;
  if (dxcRuntimeDir !== undefined) {
    dxcRuntimeResolved = await assertDxcRuntimeSourceDir(dxcRuntimeDir);
    assertDxcStagingPathsDisjoint({ dxcRuntimeDir: dxcRuntimeResolved, destination });
    dxcRuntimeAdmitted = await verifyDxcPairForDemoPackage(dxcRuntimeResolved);
  }
  const messages = (await readFile(cargoReport, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const { artifact, generated } = nativeReleaseArtifact(messages, path.join(sourceRoot, 'native/Cargo.toml'));
  let openXrKhronosLoaderAdmitted;
  if (openXrKhronosLoaderNupkg !== undefined) {
    assertOpenXrVulkanCargoArtifact(artifact);
    assertOpenXrLoaderStagingPathsDisjoint({
      nupkgPath: openXrKhronosLoaderNupkg,
      destination,
      licensePath: openXrKhronosLoaderLicense,
    });
    openXrKhronosLoaderAdmitted = await verifyOpenXrKhronosLoaderForDemoPackage(
      openXrKhronosLoaderNupkg,
      {
        ...openXrKhronosLoaderNupkgVerifyOptions,
        licensePath: openXrKhronosLoaderLicense,
        licenseVerifyOptions: openXrKhronosLoaderLicenseVerifyOptions,
      },
    );
  }
  const executableBytes = await readFile(artifact.executable);
  assertWindowsX64(executableBytes);
  const imports = inspectWindowsImports(executableBytes);
  const dependencyAudit = classifyWindowsImports(imports);
  if (requireStaticCrt && !dependencyAudit.staticVcImportsAbsent) {
    throw Error('Static CRT package still imports a VC runtime DLL');
  }
  const executableSha256 = createHash('sha256').update(executableBytes).digest('hex');
  const json = async file => JSON.parse(await readFile(file, 'utf8'));
  const files = nativeRuntimeAssets(
    await json(path.join(sourceRoot, 'assets/character/baked-v5/manifest.json')),
    await json(path.join(sourceRoot, 'engine/character/material-textures.json')),
    await json(path.join(generated.out_dir, 'rocket-mission.json')),
  );
  const sourceFiles = [
    { source: await realpath(artifact.executable), target: 'GROUND.exe', kind: 'executable' },
    ...files.map(id => ({ source: path.join(sourceRoot, id), target: id, kind: 'asset' })),
    ...['assets/README.md', 'assets/models/rocket/README.md',
      'assets/ui/ground/oswald-license.txt', 'assets/ui/ground/inter-license.txt']
      .map(id => ({ source: path.join(sourceRoot, id), target: 'notices/' + id, kind: 'existing-provenance' })),
  ];
  // Validate the whole allowlist before creating an output; never follow source symlinks.
  for (const entry of sourceFiles) {
    if (!(await lstat(entry.source)).isFile()) throw Error(`Required regular file missing: ${entry.target}`);
    const resolved = await realpath(entry.source);
    if (entry.kind !== 'executable' && !resolved.startsWith(sourceRoot + path.sep)) throw Error('Asset escapes source root');
  }
  const orbitExportDir = orbitJpegOnly
    ? undefined
    : await realpath(
      orbitDerivativesDir === undefined
        ? path.join(sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL)
        : orbitDerivativesDir,
    );
  const earthSpawnImageryAdmitted = earthSpawnImagery
    ? await verifyEarthSpawnImageryForPackage(sourceRoot)
    : undefined;
  await mkdir(destination); // Existing destinations fail; no merge, overwrite or recursive deletion.
  const orbitWorldTextureDerivatives = orbitExportDir === undefined
    ? undefined
    : await stageOrbitWorldTextureDerivatives({
      exportDir: orbitExportDir,
      sourceRoot,
      destination,
    });
  const earthSpawnImageryPack = earthSpawnImagery
    ? await stageEarthSpawnImagery({ sourceRoot, destination, admitted: earthSpawnImageryAdmitted })
    : undefined;
  const bmngTilesLodPack = bmngTilesLodDir !== undefined
    ? await stageBmngTilesLodPack({
      packSourceDir: bmngTilesLodResolved,
      destination,
      admitted: bmngTilesLodAdmitted,
    })
    : undefined;
  const dxcRuntimePair = dxcRuntimeDir !== undefined
    ? await stageDxcRuntimePair({ destination, admitted: dxcRuntimeAdmitted })
    : undefined;
  const openXrKhronosLoader = openXrKhronosLoaderNupkg !== undefined
    ? await stageOpenXrKhronosLoader({ destination, admitted: openXrKhronosLoaderAdmitted })
    : undefined;
  const entries = [];
  for (const entry of sourceFiles) {
    const target = path.join(destination, entry.target);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(entry.source, target);
    const bytes = await readFile(target);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (entry.kind === 'executable' && sha256 !== executableSha256) {
      throw Error('Executable changed after dependency inspection; package is incomplete');
    }
    entries.push({ path: entry.target, kind: entry.kind, bytes: bytes.length,
      sha256 });
  }
  if (orbitWorldTextureDerivatives) {
    for (const file of orbitWorldTextureDerivatives.files) {
      entries.push({
        path: file.path,
        kind: 'orbit-world-texture-derivative',
        bytes: file.bytes,
        sha256: file.sha256,
      });
    }
  }
  if (earthSpawnImageryPack) {
    for (const file of earthSpawnImageryPack.files) {
      entries.push({
        path: file.path,
        kind: 'earth-spawn-imagery',
        bytes: file.bytes,
        sha256: file.sha256,
      });
    }
  }
  if (bmngTilesLodPack) {
    entries.push({
      path: bmngTilesLodPack.packageRel,
      kind: 'bmng-tiles-lod',
      bytes: bmngTilesLodPack.totalBytes,
      sha256: bmngTilesLodPack.manifestSha256,
    });
  }
  if (dxcRuntimePair) {
    for (const file of dxcRuntimePair.files) {
      entries.push({
        path: file.name,
        kind: 'dxc-runtime',
        bytes: file.bytes,
        sha256: file.sha256,
      });
    }
  }
  if (openXrKhronosLoader) {
    entries.push({
      path: OPENXR_LOADER_DLL_NAME,
      kind: 'openxr-khronos-loader',
      bytes: openXrKhronosLoader.loader.bytes,
      sha256: openXrKhronosLoader.loader.sha256,
    });
    if (openXrKhronosLoader.license) {
      entries.push({
        path: OPENXR_LOADER_LICENSE_PACKAGE_REL,
        kind: 'openxr-khronos-loader-license',
        bytes: openXrKhronosLoader.license.bytes,
        sha256: openXrKhronosLoader.license.sha256,
      });
    }
  }
  const manifest = { schemaVersion: 1, kind: 'ground-windows-demo-staging', publicationReady: false,
    dependencyAudit:{...dependencyAudit,normalImports:imports.imports,delayImports:imports.delayImports},
    stagingRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8' }).trim(),
    sourceIdentity: 'Staging HEAD only; not embedded binary source attestation',
    cargoReportSha256: createHash('sha256').update(await readFile(cargoReport)).digest('hex'),
    sourceDirty: Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: sourceRoot, encoding: 'utf8' }).trim()),
    artifact: { target: artifact.target.name, features: artifact.features, profile: artifact.profile },
    openGates: ['Third-party and asset redistribution rights', 'DXC/VC runtime dependency closure',
      'Relocated release game image, input and lifecycle', 'Clean-machine install and sustained performance',
      'Store owner approval and platform delivery'],
    orbitWorldTextureDerivatives: orbitWorldTextureDerivatives ?? null,
    earthSpawnImagery: earthSpawnImageryPack ?? null,
    bmngTilesLod: bmngTilesLodPack ?? null,
    dxcRuntimePair: dxcRuntimePair ?? null,
    openXrKhronosLoader: openXrKhronosLoader ?? null,
    entries };
  await writeFile(path.join(destination, 'package-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export function parseNativeDemoCli(argv) {
  let requireStaticCrt = false;
  let orbitJpegOnly = false;
  let earthSpawnImagery = false;
  let orbitDerivativesDir;
  let bmngTilesLodDir;
  let dxcRuntimeDir;
  let openXrKhronosLoaderNupkg;
  let openXrKhronosLoaderLicense;
  const positional = [];
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--require-static-crt') requireStaticCrt = true;
    else if (token === '--orbit-jpeg-only') orbitJpegOnly = true;
    else if (token === '--earth-spawn-imagery') earthSpawnImagery = true;
    else if (token === '--orbit-derivatives-dir') {
      if (orbitDerivativesDir !== undefined) throw Error('Duplicate --orbit-derivatives-dir');
      if (i + 1 >= argv.length) throw Error('Missing value for --orbit-derivatives-dir');
      orbitDerivativesDir = path.resolve(argv[++i]);
    } else if (token === '--bmng-tiles-lod') {
      if (bmngTilesLodDir !== undefined) throw Error('Duplicate --bmng-tiles-lod');
      if (i + 1 >= argv.length) throw Error('Missing value for --bmng-tiles-lod');
      const raw = argv[++i];
      if (!path.isAbsolute(raw)) throw Error('bmng tiles-lod path must be absolute');
      bmngTilesLodDir = path.resolve(raw);
    } else if (token === '--dxc-runtime-dir') {
      if (dxcRuntimeDir !== undefined) throw Error('Duplicate --dxc-runtime-dir');
      if (i + 1 >= argv.length) throw Error('Missing value for --dxc-runtime-dir');
      const raw = argv[++i];
      if (!path.isAbsolute(raw)) throw Error('dxc runtime dir must be absolute');
      dxcRuntimeDir = path.resolve(raw);
    } else if (token === '--openxr-khronos-loader-nupkg') {
      if (openXrKhronosLoaderNupkg !== undefined) throw Error('Duplicate --openxr-khronos-loader-nupkg');
      if (i + 1 >= argv.length) throw Error('Missing value for --openxr-khronos-loader-nupkg');
      const raw = argv[++i];
      if (!path.isAbsolute(raw)) throw Error('openxr khronos loader nupkg path must be absolute');
      if (/\.dll$/i.test(raw)) throw Error('openxr khronos loader input must be Khronos nupkg, not a vendor DLL');
      openXrKhronosLoaderNupkg = path.resolve(raw);
    } else if (token === '--openxr-khronos-loader-license') {
      if (openXrKhronosLoaderLicense !== undefined) throw Error('Duplicate --openxr-khronos-loader-license');
      if (i + 1 >= argv.length) throw Error('Missing value for --openxr-khronos-loader-license');
      const raw = argv[++i];
      if (!path.isAbsolute(raw)) throw Error('openxr khronos loader license path must be absolute');
      openXrKhronosLoaderLicense = path.resolve(raw);
    } else if (token.startsWith('--')) throw Error(`Unknown CLI flag: ${token}`);
    else positional.push(token);
  }
  if (orbitJpegOnly && orbitDerivativesDir !== undefined) {
    throw Error('Cannot combine --orbit-jpeg-only with --orbit-derivatives-dir');
  }
  if (openXrKhronosLoaderLicense !== undefined && openXrKhronosLoaderNupkg === undefined) {
    throw Error('openxr khronos loader license requires --openxr-khronos-loader-nupkg');
  }
  if (positional.length !== 2) {
    throw Error('Usage: node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> [--require-static-crt] [--orbit-jpeg-only] [--earth-spawn-imagery] [--orbit-derivatives-dir <absolute-export-dir>] [--bmng-tiles-lod <absolute-verified-tiles-lod-dir>] [--dxc-runtime-dir <absolute-redist-directory>] [--openxr-khronos-loader-nupkg <absolute-OpenXR.Loader.1.1.65.nupkg>] [--openxr-khronos-loader-license <absolute-Apache-2.0.txt>]');
  }
  return {
    cargoReport: positional[0],
    destination: positional[1],
    requireStaticCrt,
    orbitJpegOnly,
    earthSpawnImagery,
    orbitDerivativesDir,
    bmngTilesLodDir,
    dxcRuntimeDir,
    openXrKhronosLoaderNupkg,
    openXrKhronosLoaderLicense,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = parseNativeDemoCli(process.argv);
  const manifest = await stageNativeDemo(cli);
  const summary = {
    files: manifest.entries.length,
    bytes: manifest.entries.reduce((n, e) => n + e.bytes, 0),
    publicationReady: manifest.publicationReady,
    openGates: manifest.openGates,
    orbitWorldTextureDerivatives: manifest.orbitWorldTextureDerivatives,
    earthSpawnImagery: manifest.earthSpawnImagery,
  };
  if (manifest.bmngTilesLod != null) summary.bmngTilesLod = manifest.bmngTilesLod;
  if (manifest.dxcRuntimePair != null) summary.dxcRuntimePair = manifest.dxcRuntimePair;
  if (manifest.openXrKhronosLoader != null) summary.openXrKhronosLoader = manifest.openXrKhronosLoader;
  console.log(JSON.stringify(summary, null, 2));
}
