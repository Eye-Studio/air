import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const [captureRoot, rendererRoot, outputRoot] = process.argv.slice(2);
assert.ok(captureRoot && rendererRoot && outputRoot);
const sha = data => createHash('sha256').update(data).digest('hex');
const archive = { schema: 1, files: {}, sources: {}, blobs: {} };
function put(data) {
  const sha256 = sha(data); archive.blobs[sha256] ??= data.toString('base64');
  return { bytes: data.length, sha256 };
}
const probe = resolve(captureRoot, 'probe'), root = resolve(rendererRoot);
for (const name of await readdir(probe)) archive.files['probe/' + name] = put(await readFile(join(probe, name)));
for (const name of ['owner.json', 'stdout.log', 'stderr.log']) archive.files[name] = put(await readFile(resolve(captureRoot, name)));
const provenance = JSON.parse(await readFile(join(probe, 'renderer-sources.json')));
for (const row of provenance.files) {
  const path = resolve(root, row.relativePath); assert.ok(path.startsWith(root + sep));
  const data = await readFile(path); assert.equal(sha(data), row.sha256, row.relativePath);
  archive.sources[row.relativePath] = put(data);
}
const meta = JSON.parse(await readFile(join(probe, 'input-metadata.json')));
for (const [path, expected] of Object.entries(meta.sourceHashes)) {
  const absolute = resolve(root, path); assert.ok(absolute.startsWith(root + sep));
  const data = await readFile(absolute); assert.equal(sha(data), expected); archive.sources[path] = put(data);
}
const output = resolve(outputRoot); await mkdir(output, { recursive: true });
const zipped = gzipSync(JSON.stringify(archive), { level: 9 });
await writeFile(join(output, 'capture.json.gz'), zipped, { flag: 'wx' });
await writeFile(join(output, 'manifest.json'), JSON.stringify({ schema: 1, bytes: zipped.length, sha256: sha(zipped) }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ bytes: zipped.length, sha256: sha(zipped), blobs: Object.keys(archive.blobs).length }));
