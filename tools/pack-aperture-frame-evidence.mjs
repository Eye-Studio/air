import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, basename } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const sourceFiles = ['tools/aperture-frame-gpu.mjs', 'tools/aperture-frame-reference.mjs',
  'tools/helpers/aperture-frame-fixture.mjs', 'engine/render/aperture-samples.mjs',
  'rhi/webgpu-aperture-integration-owner.mjs', 'shaders/webgpu/ray-aperture-integration.js',
  'shaders/webgpu/ray-primary-entry.js', 'shaders/webgpu/ray-pro-gbuffer.js',
  'shaders/webgpu/ray-direct-transport-builder.js'];
const pixelSources = ['tools/aperture-pixel-frame-gpu.mjs', 'tools/helpers/aperture-pixel-fixture.mjs',
  'engine/render/aperture-pixel-samples.mjs', 'shaders/webgpu/ray-aperture-pixel-sampling.js',
  'shaders/webgpu/aperture-pixel-transport.mjs', 'rhi/webgpu-aperture-integration-owner.mjs',
  'native/tools/export-aperture-pixel.mjs', 'tools/dof-occlusion-reference.mjs',
  'tools/aperture-frame-reference.mjs', 'shaders/webgpu/ray-pro-gbuffer.js',
  'shaders/webgpu/ray-direct-transport-builder.js'];
const sha = b => createHash('sha256').update(b).digest('hex');

export async function pack([input, output, mode = 'frame']) {
  assert.ok(isAbsolute(input) && isAbsolute(output));
  assert.ok(mode === 'frame' || mode === 'pixel');
  const reportBytes = await readFile(join(input, 'report.json')), report = JSON.parse(reportBytes);
  assert.equal(report.executionPassed, true); assert.equal(report.ordinaryAccepted, false);
  if (mode === 'frame') {
    assert.equal(report.geometryMismatches, 0); assert.ok(report.geometryWitnesses > 100);
  } else {
    assert.equal(report.parity.length, 2);
    for (const p of report.parity) assert.ok(p.error.maximum <= .004);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  }
  const entries = [];
  let bytesRead = 0;
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.equal(basename(name), name); assert.ok(!name.includes('\\'));
    const bytes = await readFile(join(input, name)); bytesRead += bytes.length;
    assert.ok(bytesRead < 64 * 1024 ** 2); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
    const compressed = name.endsWith('.bin') && bytes.length > 32768;
    entries.push({ name, file: name + (compressed ? '.gz' : ''), bytes,
      stored: compressed ? gzipSync(bytes, { level: 9 }) : bytes, compressed });
  }
  entries.push({ name: 'report.json', file: 'report.json', bytes: reportBytes, stored: reportBytes, compressed: false });
  // Validate inputs before creating the immutable destination.
  await mkdir(output); await mkdir(join(output, 'gpu')); await mkdir(join(output, 'sources'));
  const artifacts = {};
  for (const e of entries) {
    await writeFile(join(output, 'gpu', e.file), e.stored, { flag: 'wx' });
    artifacts[e.name] = { file: `gpu/${e.file}`, compressed: e.compressed, bytes: e.bytes.length,
      sha256: sha(e.bytes), storedBytes: e.stored.length, storedSha256: sha(e.stored) };
  }
  const root = fileURLToPath(new URL('../', import.meta.url)), sources = {};
  const selectedSources = mode === 'frame' ? sourceFiles : pixelSources;
  for (const path of selectedSources) {
    const bytes = await readFile(resolve(root, path)), file = `sources/${path.replaceAll('/', '__')}.txt`;
    await writeFile(join(output, file), bytes, { flag: 'wx' }); sources[path] = { file, bytes: bytes.length, sha256: sha(bytes) };
  }
  await writeFile(join(output, 'index.json'), JSON.stringify({ mode, scope: report.scope, artifacts, sources }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ files: entries.length, sources: selectedSources.length, rawBytes: bytesRead,
    storedBytes: entries.reduce((n, e) => n + e.stored.length, 0) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  pack(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
