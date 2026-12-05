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

export { assetId, nativeRuntimeAssets };
export {
  ORBIT_WORLD_TEXTURE_PINNED_REL,
  stageOrbitWorldTextureDerivatives,
} from './helpers/orbit-world-texture-derivative-package.mjs';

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

export const OFFLINE_DXC_PAIR_ALLOWLIST = Object.freeze(['dxcompiler.dll', 'dxil.dll']);

export function assertWindowsX64(bytes) {
  if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d) throw Error('Expected Windows PE executable');
  const pe = bytes.readUInt32LE(0x3c);
  if (pe > bytes.length - 26 || bytes.readUInt32LE(pe) !== 0x4550
    || bytes.readUInt16LE(pe + 4) !== 0x8664 || bytes.readUInt16LE(pe + 24) !== 0x20b) {
    throw Error('Expected Windows x64 PE32+ executable');
  }
}

export function assertWindowsX64Dll(bytes) {
  if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d) throw Error('Expected Windows PE DLL');
  const pe = bytes.readUInt32LE(0x3c);
  if (pe > bytes.length - 26 || bytes.readUInt32LE(pe) !== 0x4550
    || bytes.readUInt16LE(pe + 4) !== 0x8664 || bytes.readUInt16LE(pe + 24) !== 0x20b) {
    throw Error('Expected Windows x64 PE32+ DLL');
  }
  if ((bytes.readUInt16LE(pe + 22) & 0x2000) === 0) throw Error('Expected Windows x64 DLL image characteristic');
}

async function assertRegularFile(filePath, label) {
  const stat = await lstat(filePath);
  if (stat.isSymbolicLink()) throw Error(`${label} must be a regular file, not a symlink or reparse link`);
  if (!stat.isFile()) throw Error(`${label} must be a regular file`);
}

export async function resolveOfflineDxcPairSources(dxcPairDir) {
  if (typeof dxcPairDir !== 'string' || !path.isAbsolute(dxcPairDir)) {
    throw Error('dxcPairDir must be an absolute path when provided');
  }
  const dirStat = await lstat(dxcPairDir);
  if (dirStat.isSymbolicLink()) throw Error('Offline DXC pair directory must be a regular directory');
  if (!dirStat.isDirectory()) throw Error('Offline DXC pair directory must be a regular directory');
  const pairDir = await realpath(dxcPairDir);
  const sources = [];
  for (const target of OFFLINE_DXC_PAIR_ALLOWLIST) {
    const sourcePath = path.join(pairDir, target);
    let stat;
    try {
      stat = await lstat(sourcePath);
    } catch (err) {
      if (err?.code === 'ENOENT') throw Error(`Incomplete offline DXC pair: missing ${target}`);
      throw err;
    }
    await assertRegularFile(sourcePath, `Offline DXC pair file ${target}`);
    const source = await realpath(sourcePath);
    const bytes = await readFile(sourcePath);
    if (bytes.length !== stat.size) throw Error(`Offline DXC pair file changed during validation: ${target}`);
    assertWindowsX64Dll(bytes);
    sources.push({
      source,
      target,
      kind: 'offline-dxc-pair',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    });
  }
  return { pairDir, sources };
}

export async function stageNativeDemo({
  cargoReport,
  destination,
  sourceRoot = root,
  requireStaticCrt = false,
  orbitDerivativesDir = undefined,
  orbitJpegOnly = false,
  dxcPairDir = undefined,
}) {
  if (typeof requireStaticCrt !== 'boolean') throw Error('Static CRT requirement must be boolean');
  if (typeof orbitJpegOnly !== 'boolean') throw Error('orbitJpegOnly must be boolean');
  if (orbitJpegOnly && orbitDerivativesDir !== undefined) {
    throw Error('orbitJpegOnly cannot combine with orbitDerivativesDir');
  }
  if (orbitDerivativesDir !== undefined
    && (typeof orbitDerivativesDir !== 'string' || !path.isAbsolute(orbitDerivativesDir))) {
    throw Error('orbitDerivativesDir must be an absolute path when provided');
  }
  if (dxcPairDir !== undefined
    && (typeof dxcPairDir !== 'string' || !path.isAbsolute(dxcPairDir))) {
    throw Error('dxcPairDir must be an absolute path when provided');
  }
  sourceRoot = await realpath(sourceRoot);
  const messages = (await readFile(cargoReport, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const { artifact, generated } = nativeReleaseArtifact(messages, path.join(sourceRoot, 'native/Cargo.toml'));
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
  const offlineDxcPair = dxcPairDir === undefined ? undefined : await resolveOfflineDxcPairSources(dxcPairDir);
  const orbitExportDir = orbitJpegOnly
    ? undefined
    : await realpath(
      orbitDerivativesDir === undefined
        ? path.join(sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL)
        : orbitDerivativesDir,
    );
  destination = path.resolve(destination);
  await mkdir(destination); // Existing destinations fail; no merge, overwrite or recursive deletion.
  const orbitWorldTextureDerivatives = orbitExportDir === undefined
    ? undefined
    : await stageOrbitWorldTextureDerivatives({
      exportDir: orbitExportDir,
      sourceRoot,
      destination,
    });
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
  if (offlineDxcPair) {
    for (const dxc of offlineDxcPair.sources) {
      const target = path.join(destination, dxc.target);
      await copyFile(dxc.source, target);
      const bytes = await readFile(target);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== dxc.sha256 || bytes.length !== dxc.bytes) {
        throw Error('Offline DXC pair file changed after validation; package is incomplete');
      }
      entries.push({ path: dxc.target, kind: dxc.kind, bytes: bytes.length, sha256 });
    }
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
    offlineDxcPair: offlineDxcPair === undefined ? null : {
      sourceDirectory: offlineDxcPair.pairDir,
      allowlist: [...OFFLINE_DXC_PAIR_ALLOWLIST],
      redistributionCleared: false,
      note: 'Explicit operator-provided pair only; no SDK discovery or redistribution clearance',
    },
    entries };
  await writeFile(path.join(destination, 'package-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

function parseNativeDemoCli(argv) {
  let requireStaticCrt = false;
  let orbitJpegOnly = false;
  let orbitDerivativesDir;
  let dxcPairDir;
  const positional = [];
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--require-static-crt') requireStaticCrt = true;
    else if (token === '--orbit-jpeg-only') orbitJpegOnly = true;
    else if (token === '--orbit-derivatives-dir') {
      if (i + 1 >= argv.length) throw Error('Missing value for --orbit-derivatives-dir');
      orbitDerivativesDir = path.resolve(argv[++i]);
    } else if (token === '--dxc-pair-dir') {
      if (i + 1 >= argv.length) throw Error('Missing value for --dxc-pair-dir');
      dxcPairDir = path.resolve(argv[++i]);
    } else if (token.startsWith('--')) throw Error(`Unknown CLI flag: ${token}`);
    else positional.push(token);
  }
  if (orbitJpegOnly && orbitDerivativesDir !== undefined) {
    throw Error('Cannot combine --orbit-jpeg-only with --orbit-derivatives-dir');
  }
  if (positional.length !== 2) {
    throw Error('Usage: node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory> [--require-static-crt] [--orbit-jpeg-only] [--orbit-derivatives-dir <absolute-export-dir>] [--dxc-pair-dir <absolute-offline-dxc-directory>]');
  }
  return {
    cargoReport: positional[0],
    destination: positional[1],
    requireStaticCrt,
    orbitJpegOnly,
    orbitDerivativesDir,
    dxcPairDir,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = parseNativeDemoCli(process.argv);
  const manifest = await stageNativeDemo(cli);
  console.log(JSON.stringify({
    files: manifest.entries.length,
    bytes: manifest.entries.reduce((n, e) => n + e.bytes, 0),
    publicationReady: manifest.publicationReady,
    openGates: manifest.openGates,
    orbitWorldTextureDerivatives: manifest.orbitWorldTextureDerivatives,
  }, null, 2));
}
