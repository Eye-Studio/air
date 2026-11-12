import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFrameClockDiagnostic} from './frame-clock-diagnostic-evidence.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export async function packFrameClockDiagnostic(input, output) {
  const files = {}, blobs = {};
  const retain = async name => {
    if (files[name]) return Buffer.from(blobs[files[name].sha256].base64, 'base64');
    const bytes = await readFile(join(input, name)), hash = sha(bytes);
    files[name] = {sha256: hash, bytes: bytes.length};
    blobs[hash] ??= {base64: bytes.toString('base64'), bytes: bytes.length};
    return bytes;
  };
  const result = await readFrameClockDiagnostic('', {read: retain});
  // Keep actual shader/lifecycle context, not unrelated rendered assets or DEM.
  for (const name of ['fixture.json', 'point-pair-pipelines.json', 'point-pair-runtime.json',
    'point-pair-0-canonical.wgsl', 'point-pair-0-candidate.wgsl', 'point-pair-0-diagnostics.json',
    'final-progress.json', 'report.json', 'source-tools__rocket-rhi-frame-gpu.mjs',
    'source-tools__helpers__observed-frame-cohort.mjs', 'source-tools__gpu-clock-observer.mjs']) {
    await retain('probe/' + name);
  }
  const replay = await readFrameClockDiagnostic('', {read: async name => {
    const ref = files[name]; assert.ok(ref, 'Missing retained diagnostic: ' + name);
    const bytes = Buffer.from(blobs[ref.sha256].base64, 'base64');
    assert.equal(bytes.length, ref.bytes); assert.equal(sha(bytes), ref.sha256);
    return bytes;
  }});
  assert.deepEqual(replay, result);
  const archive = {schema: 1, parents: [], cases: {clock: {files}}, blobs};
  const packed = gzipSync(Buffer.from(JSON.stringify(archive)), {level: 9});
  const manifest = {schema: 1, parents: [], bytes: packed.length, sha256: sha(packed),
    files: Object.keys(files).length, uniqueBlobs: Object.keys(blobs).length,
    scope: 'Selected clock/frame diagnostics only; no HDR/image or full scene replay acceptance',
    result, promotion: {approved: false, reason: 'Diagnostic instrumentation is not performance qualification'}};
  await mkdir(output, {recursive: true});
  await writeFile(join(output, 'capture.json.gz'), packed, {flag: 'wx'});
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
  return {bytes: manifest.bytes, sha256: manifest.sha256, files: manifest.files, uniqueBlobs: manifest.uniqueBlobs};
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.equal(process.argv.length, 4);
  console.log(JSON.stringify(await packFrameClockDiagnostic(resolve(process.argv[2]), resolve(process.argv[3]))));
}
