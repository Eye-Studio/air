import { copyFile, mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// CPU-only relocated-package witness. Never launches the game, GPU or a window.
const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const [probeArgument, destinationArgument] = process.argv.slice(2);
if (!probeArgument || !destinationArgument || process.argv.length !== 4) {
  throw Error('Usage: node tools/verify-native-resource-mount.mjs <texture-load-probe> <new-staging-directory>');
}
const probe = await realpath(probeArgument);
const destination = path.resolve(destinationArgument);
await mkdir(destination, { recursive: true });
if ((await readdir(destination)).length) throw Error('Staging directory must be empty; nothing was deleted');
const packageRoot = path.join(destination, 'package');
const unrelated = path.join(destination, 'unrelated-cwd');
await mkdir(unrelated);
const spec = JSON.parse(await readFile(path.join(sourceRoot, 'engine/character/material-textures.json'), 'utf8'));
const files = [...new Set([
  'assets/lab/floor_smoked_oak.png', 'assets/lab/wall_plaster.jpg',
  ...['color', 'normal', 'metallic', 'roughness'].map(key => `assets/character/textures/${spec[key]}`),
])];
const copied = [];
for (const relative of files) {
  if (!relative.startsWith('assets/') || relative.includes('..') || relative.includes('\\')) throw Error('Invalid asset path');
  const target = path.join(packageRoot, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(path.join(sourceRoot, relative), target);
  const bytes = await readFile(target);
  copied.push({ relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}
const packagedProbe = path.join(packageRoot, path.basename(probe));
await copyFile(probe, packagedProbe);
const probeBytes = await readFile(probe);
const probeSha256 = createHash('sha256').update(probeBytes).digest('hex');
if (createHash('sha256').update(await readFile(packagedProbe)).digest('hex') !== probeSha256) {
  throw Error('Copied probe differs from the built executable');
}
const env = { ...process.env };
delete env.AIR_RESOURCE_ROOT;
function run(executable, resourceRoot) {
  const localEnv = { ...env };
  if (resourceRoot !== undefined) localEnv.AIR_RESOURCE_ROOT = resourceRoot;
  const result = spawnSync(executable, ['lab'], {
    cwd: unrelated, env: localEnv, encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  if (result.error) throw result.error;
  return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
}
const explicit = run(probe, sourceRoot);
const sibling = run(packagedProbe);
const invalid = run(packagedProbe, path.join(destination, 'missing-root'));
function fingerprint(result) {
  if (result.exitCode !== 0) throw Error(result.stderr);
  const match = result.stdout.match(/rgba_bytes=(\d+) fingerprint=([0-9a-f]+)/);
  if (!match) throw Error('Probe did not report decoded image fingerprint');
  return match.slice(1).join(':');
}
if (fingerprint(explicit) !== fingerprint(sibling)) throw Error('Relocated decoded textures differ');
if (!sibling.stdout.includes(`Resource root: ${packageRoot}`)) throw Error('Probe did not select executable sibling assets');
if (invalid.exitCode === 0 || !invalid.stderr.includes('Resource root must be absolute and contain assets/')) {
  throw Error('Invalid explicit root silently fell back');
}
console.log(JSON.stringify({ schemaVersion: 1, kind: 'native-relocated-resource-mount',
  gpuExecuted: false, gameExecuted: false, packageRoot, cwd: unrelated, copied,
  probe: { bytes: probeBytes.length, sha256: probeSha256 },
  decodedFingerprint: fingerprint(sibling), explicit, sibling, invalid }, null, 2));
