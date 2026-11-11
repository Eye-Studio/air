import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const [captureRoot, rendererRoot, outputRoot] = process.argv.slice(2);
assert.ok(captureRoot && rendererRoot && outputRoot);
const sha = data => createHash('sha256').update(data).digest('hex');
const archive = { schema: 1, files: {}, rendererSources: {}, runnerSources: {}, blobs: {} };
function put(data) {
  const sha256 = sha(data); archive.blobs[sha256] ??= data.toString('base64');
  return { bytes: data.length, sha256 };
}
const probe = resolve(captureRoot, 'probe');
const manifest = JSON.parse(await readFile(join(probe, 'manifest.json')));
const names = await readdir(probe);
assert.deepEqual(names.filter(name => name !== 'manifest.json').sort(), Object.keys(manifest.pins).sort());
for (const name of names) {
  const data = await readFile(join(probe, name));
  if (name !== 'manifest.json') assert.deepEqual(put(data), manifest.pins[name], name);
  archive.files['probe/' + name] = put(data);
}
for (const name of ['owner.json', 'stdout.log', 'stderr.log']) archive.files[name] = put(await readFile(resolve(captureRoot, name)));
const provenance = JSON.parse(await readFile(join(probe, 'source-provenance.json')));
for (const [path, expected] of Object.entries(provenance.files)) {
  assert.ok(/^(shaders\/webgpu\/[a-zA-Z0-9._-]+\.(js|mjs)|rhi\/webgpu-pro-pipelines\.js|tests\/helpers\/ray-transport\.mjs)$/.test(path));
  const data = await readFile(resolve(rendererRoot, path)); assert.deepEqual(put(data), expected, path);
  archive.rendererSources[path] = put(data);
}
for (const path of ['tools/specular-character-shadow-gpu.mjs', 'tools/helpers/specular-character-shadow-input.mjs',
  'tools/helpers/character-visibility-reference.mjs', 'tools/rocket-specular-light-evidence.mjs',
  'engine/character/prepare-model.mjs', 'engine/character/skinning.mjs', 'engine/character/shadow-bvh.mjs', 'package-lock.json']) {
  archive.runnerSources[path] = put(await readFile(path));
}
const output = resolve(outputRoot); await mkdir(output);
const zipped = gzipSync(JSON.stringify(archive), { level: 9 });
await writeFile(join(output, 'capture.json.gz'), zipped, { flag: 'wx' });
await writeFile(join(output, 'manifest.json'), JSON.stringify({ schema: 1, bytes: zipped.length, sha256: sha(zipped) }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ bytes: zipped.length, sha256: sha(zipped), blobs: Object.keys(archive.blobs).length }));
