import { readFile, writeFile, copyFile, mkdir, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Reuse an existing HTTPS host without changing its ordinary entrypoint/data.
const [input, host, name] = process.argv.slice(2);
if (![input, host].every(value => value && path.isAbsolute(value))
  || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(name ?? '')) throw Error('Built dist, host dist absolute paths and unique candidate name required');
const source = await realpath(input), target = await realpath(host);
if (source === target) throw Error('Candidate and serving dist must differ');
const manifestBytes = await readFile(path.join(source, 'build-info.json'));
const manifest = JSON.parse(manifestBytes);
const hostManifest = JSON.parse(await readFile(path.join(target, 'build-info.json')));
if (JSON.stringify(manifest.uiAssets) !== JSON.stringify(hostManifest.uiAssets)) throw Error('Shared UI assets differ; do not silently substitute the host data');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bundles = {};
for (const file of Object.values(manifest.bundles)) {
  const match = /^(?:app|character|styles)\.([0-9a-f]{10})\.(?:js|css)$/.exec(file);
  if (!match) throw Error('Unexpected bundle filename');
  const bytes = await readFile(path.join(source, file));
  if (!sha(bytes).startsWith(match[1])) throw Error('Bundle content address differs');
  bundles[file] = { bytes, sha256: sha(bytes) };
}
for (const file of ['pkg/physics_wasm.js', 'pkg/physics_wasm_bg.wasm', 'vendor/jolt-physics/dist/jolt-physics.wasm-compat.js']) {
  if (sha(await readFile(path.join(source, file))) !== sha(await readFile(path.join(target, file)))) throw Error(`Shared runtime differs: ${file}`);
}
const html = await readFile(path.join(source, 'ground/index.html'));
if (!html.toString().includes('<base href="/" />')) throw Error('Candidate game HTML requires root base href');
const directory = path.join(target, 'tests', name);
await mkdir(path.dirname(directory), { recursive: true });
await mkdir(directory);
for (const [file, { bytes }] of Object.entries(bundles)) {
  try { await copyFile(path.join(source, file), path.join(target, file), constants.COPYFILE_EXCL); }
  catch (error) {
    if (error.code !== 'EEXIST' || sha(await readFile(path.join(target, file))) !== sha(bytes)) throw error;
  }
}
await writeFile(path.join(directory, 'index.html'), html, { flag: 'wx' });
await writeFile(path.join(directory, 'build-info.json'), manifestBytes, { flag: 'wx' });
console.log(JSON.stringify({ directory, revision: manifest.revision, dirty: manifest.dirty,
  bundles: Object.fromEntries(Object.entries(bundles).map(([key, value]) => [key, value.sha256])),
  ordinaryEntrypointUnchanged: true, sharedWorldData: 'Existing host assets; not independently revalidated here' }));
