import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export function assetId(value) {
  if (typeof value !== 'string' || !value.startsWith('assets/') || /[\\:\0]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..')) throw Error('Invalid runtime asset identifier');
  return value;
}

export function nativeRuntimeAssets(character, materials, rocket) {
  if (character?.version !== 5) throw Error('Expected cooked character v5');
  const base = 'assets/character/baked-v5/';
  const blob = value => {
    if (typeof value !== 'string' || value.includes('/')) throw Error('Invalid cooked blob filename');
    return assetId(base + value);
  };
  const files = [
    'assets/earth_bmng_august_16384.jpg', 'assets/earth_black_marble_8192.jpg',
    'assets/lab/floor_smoked_oak.png', 'assets/lab/wall_plaster.jpg', base + 'manifest.json',
    ...['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].map(key => blob(character.mesh?.attributes?.[key]?.file)),
    blob(character.mesh?.indices?.file),
    ...['color', 'normal', 'metallic', 'roughness'].map(key => {
      const name = materials?.[key];
      if (typeof name !== 'string' || name.includes('/')) throw Error('Invalid material filename');
      return assetId('assets/character/textures/' + name);
    }),
    assetId(rocket?.render?.mesh), assetId(rocket?.render?.texture),
  ];
  return [...new Set(files)].sort();
}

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

export async function stageNativeDemo({ cargoReport, destination, sourceRoot = root }) {
  sourceRoot = await realpath(sourceRoot);
  const messages = (await readFile(cargoReport, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const { artifact, generated } = nativeReleaseArtifact(messages, path.join(sourceRoot, 'native/Cargo.toml'));
  assertWindowsX64(await readFile(artifact.executable));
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
  destination = path.resolve(destination);
  await mkdir(destination); // Existing destinations fail; no merge, overwrite or recursive deletion.
  const entries = [];
  for (const entry of sourceFiles) {
    const target = path.join(destination, entry.target);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(entry.source, target);
    const bytes = await readFile(target);
    entries.push({ path: entry.target, kind: entry.kind, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  const manifest = { schemaVersion: 1, kind: 'ground-windows-demo-staging', publicationReady: false,
    stagingRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8' }).trim(),
    sourceIdentity: 'Staging HEAD only; not embedded binary source attestation',
    cargoReportSha256: createHash('sha256').update(await readFile(cargoReport)).digest('hex'),
    sourceDirty: Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: sourceRoot, encoding: 'utf8' }).trim()),
    artifact: { target: artifact.target.name, features: artifact.features, profile: artifact.profile },
    openGates: ['Third-party and asset redistribution rights', 'DXC/VC runtime dependency closure',
      'Relocated release game image, input and lifecycle', 'Clean-machine install and sustained performance',
      'Store owner approval and platform delivery'], entries };
  await writeFile(path.join(destination, 'package-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4) throw Error('Usage: node tools/native-demo-package.mjs <complete-cargo-jsonl> <new-output-directory>');
  const manifest = await stageNativeDemo({ cargoReport: process.argv[2], destination: process.argv[3] });
  console.log(JSON.stringify({ files: manifest.entries.length, bytes: manifest.entries.reduce((n, e) => n + e.bytes, 0),
    publicationReady: manifest.publicationReady, openGates: manifest.openGates }, null, 2));
}
