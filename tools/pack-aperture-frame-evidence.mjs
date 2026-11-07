import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, basename, dirname } from 'node:path';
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
const lensSources = ['tools/aperture-lens-state-gpu.mjs', 'tools/helpers/aperture-indirect-fixture.mjs',
  'shaders/webgpu/aperture-lens-state.mjs', 'shaders/webgpu/aperture-lens-effects.mjs',
  'engine/render/aperture-lens-state-plan.mjs', 'native/tools/export-aperture-lens-state.mjs',
  'native/tools/export-aperture-direct.mjs', 'engine/render/aperture-pixel-samples.mjs',
  'shaders/webgpu/aperture-pixel-transport.mjs', 'shaders/webgpu/ray-aperture-pixel-sampling.js',
  'shaders/webgpu/ray-pro-gbuffer.js', 'shaders/webgpu/ray-box-materials.js',
  'shaders/webgpu/ray-direct-transport-builder.js', 'tools/helpers/aperture-pixel-fixture.mjs',
  'tools/dof-occlusion-reference.mjs', 'tools/aperture-frame-reference.mjs'];
const specularSources = ['tools/aperture-specular-gpu.mjs', 'tools/helpers/aperture-specular-fixture.mjs',
  'shaders/webgpu/aperture-lens-specular.mjs', 'native/tools/export-aperture-specular.mjs',
  'native/tools/export-aperture-direct.mjs', 'engine/render/aperture-lens-state-plan.mjs',
  'shaders/webgpu/aperture-lens-state.mjs', 'shaders/webgpu/ray-specular-transport-builder.js',
  'shaders/webgpu/ray-lighting-stage-builder.js', 'shaders/webgpu/ray-pro-effects-reflect.js',
  'shaders/webgpu/ray-header.js', 'tools/helpers/aperture-pixel-fixture.mjs',
  'tools/dof-occlusion-reference.mjs', 'tools/aperture-frame-reference.mjs'];
const sha = b => createHash('sha256').update(b).digest('hex');
const glossySources = [...specularSources, 'tools/aperture-glossy-gpu.mjs',
  'tools/helpers/aperture-glossy-fixture.mjs', 'shaders/webgpu/glossy-dry-compact.mjs',
  'shaders/webgpu/aperture-lens-glossy.mjs', 'shaders/webgpu/optical-stage-camera.mjs',
  'shaders/webgpu/ray-glossy-transport-builder.js', 'native/tools/export-aperture-glossy.mjs'];
const glassSources = [...lensSources, 'tools/aperture-glass-gpu.mjs',
  'tools/helpers/aperture-glass-fixture.mjs', 'tools/helpers/glass-cpu-camera-reference.mjs',
  'shaders/webgpu/aperture-lens-glass.mjs', 'shaders/webgpu/optical-stage-camera.mjs',
  'shaders/webgpu/ray-glass-transport-builder.js', 'shaders/webgpu/ray-lighting-stage-builder.js',
  'shaders/webgpu/ray-shading.js', 'native/tools/export-aperture-glass.mjs'];
const characterSources = ['tools/character-bvh-visibility-gpu.mjs',
  'tools/helpers/character-visibility-reference.mjs', 'tools/helpers/character-optical-primary-fixture.mjs',
  'shaders/webgpu/character-bvh-visibility.mjs', 'shaders/webgpu/ray-character.js',
  'engine/character/shadow-bvh.mjs', 'engine/character/skinning.mjs', 'engine/character/prepare-model.mjs',
  'engine/character/material-textures.json', 'shaders/webgpu/ray-header.js', 'shaders/webgpu/ray-scene.js',
  'shaders/webgpu/ray-pro-gbuffer.js', 'shaders/webgpu/aperture-pixel-transport.mjs',
  'shaders/webgpu/aperture-lens-state.mjs', 'engine/render/aperture-pixel-samples.mjs',
  'tools/dof-occlusion-reference.mjs', 'tools/aperture-frame-reference.mjs', 'native/tools/export-character-visibility.mjs'];

export async function pack([input, output, mode = 'frame', native]) {
  assert.ok(isAbsolute(input) && isAbsolute(output));
  assert.ok(['frame', 'pixel', 'lens', 'specular', 'glossy', 'glass', 'character'].includes(mode));
  if (native) assert.ok(['lens', 'specular', 'glossy', 'glass', 'character'].includes(mode) && isAbsolute(native));
  const reportBytes = await readFile(join(input, 'report.json')), report = JSON.parse(reportBytes);
  assert.equal(report.executionPassed, true); assert.equal(report.ordinaryAccepted, false);
  if (mode === 'character') {
    assert.equal(report.poses.length, 2); assert.equal(report.rayCount, 256);
    for (const p of report.poses) {
      assert.equal(p.triangles, 94800); assert.equal(p.vertices, 65691);
      assert.ok(p.hits > 20 && p.misses > 20 && p.maximumDistanceError <= .0001 && p.maximumUvError <= .001);
    }
    assert.ok(report.opticalPrimary.characterPixels > 100 && report.opticalPrimary.wrongSilhouettePixels > 100);
    assert.ok(report.opticalPrimary.maximumDistanceError <= .0001 && report.opticalPrimary.maximumMaterialError <= .004);
    assert.equal(report.opticalPrimary.lateRaster, false); assert.equal(report.opticalPrimary.raySubsetTriangles, 0);
    assert.equal(report.opticalPrimary.fullMeshTriangles, 94800);
    assert.deepEqual(report.invalidMetadataControls, ['absent', 'invalid-range', 'fractional']);
    assert.ok(report.equalDistanceTie.hits > 0); assert.equal(report.equalDistanceTie.preferredTriangle, 0);
    assert.equal(report.equalDistanceTie.reversedLeafOrder, true);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'frame') {
    assert.equal(report.geometryMismatches, 0); assert.ok(report.geometryWitnesses > 100);
  } else if (mode === 'pixel') {
    assert.equal(report.parity.length, 2);
    for (const p of report.parity) assert.ok(p.error.maximum <= .004);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'lens') {
    assert.ok(report.parity.maximum <= .004 && report.indirectParity.maximum <= .004);
    assert.ok(report.wrongError.maximum > .004 && report.indirectWrongError.maximum > .004);
    assert.ok(report.indirectContribution.maximum > .01);
    assert.equal(report.stateABI.additionalTextureBytes, 0);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else {
    assert.equal(report.stageCount, 5); assert.equal(report.recordBytesPerPixel, mode === 'glossy' ? 1120 : mode === 'glass' ? 1104 : 384);
    if (mode === 'glossy') {
      assert.equal(report.compactionByteExact, true); assert.equal(report.originalRecordBytesPerPixel, 5344);
      assert.equal(report.maximumRays, 6); assert.ok(report.multiRayPixels > 0);
    }
    assert.ok(report.parity.maximum <= .004);
    if (mode === 'glass') {
      for (const key of ['ringPixels', 'insideLenses', 'outsideLenses', 'refractedPixels', 'transmittedPixels', 'threeLegPixels'])
        assert.ok(Number.isSafeInteger(report[key]) && report[key] > 0);
      assert.equal(report.insideLenses + report.outsideLenses, report.ringPixels);
    } else assert.ok(report.directParity.maximum <= .004);
    assert.ok(report.wrongError.maximum > .004 && report.contribution.maximum > .01);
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
  // Validate GPU inputs before creating the immutable destination.
  await mkdir(output); await mkdir(join(output, 'gpu')); await mkdir(join(output, 'sources'));
  const artifacts = {};
  for (const e of entries) {
    await writeFile(join(output, 'gpu', e.file), e.stored, { flag: 'wx' });
    artifacts[e.name] = { file: `gpu/${e.file}`, compressed: e.compressed, bytes: e.bytes.length,
      sha256: sha(e.bytes), storedBytes: e.stored.length, storedSha256: sha(e.stored) };
  }
  const root = fileURLToPath(new URL('../', import.meta.url)), sources = {};
  const selectedSources = mode === 'frame' ? sourceFiles : mode === 'pixel' ? pixelSources : mode === 'lens' ? lensSources : mode === 'glossy' ? glossySources : mode === 'glass' ? glassSources : mode === 'character' ? characterSources : specularSources;
  for (const path of selectedSources) {
    const bytes = await readFile(resolve(root, path)), file = `sources/${path.replaceAll('/', '__')}.txt`;
    await writeFile(join(output, file), bytes, { flag: 'wx' }); sources[path] = { file, bytes: bytes.length, sha256: sha(bytes) };
  }
  const nativeArtifacts = {};
  if (native) {
    const manifestBytes = await readFile(join(native, 'manifest.json')), manifest = JSON.parse(manifestBytes);
    assert.equal(manifest.records.length, mode === 'lens' ? 24 : mode === 'character' ? 6 : 15); assert.equal(manifest.nagaValidated, true);
    assert.equal(manifest.runtimeActivated, false); assert.equal(manifest.gpuExecuted, false);
    const files = [['manifest.json', manifestBytes]];
    for (const pin of manifest.records) {
      assert.match(pin.file, /^(lab|world-dry|world-dry-relief)\/[a-z0-9-]+\.wgsl$/);
      const bytes = await readFile(join(native, pin.file)); bytesRead += bytes.length;
      assert.ok(bytesRead < 64 * 1024 ** 2); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
      assert.equal(pin.validation.exitCode, 0); assert.match(pin.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
      files.push([pin.file, bytes]);
    }
    for (const [name, bytes] of files) {
      const compressed = bytes.length > 32768, file = `native/${name}${compressed ? '.gz' : ''}`;
      const stored = compressed ? gzipSync(bytes, { level: 9 }) : bytes;
      await mkdir(dirname(join(output, file)), { recursive: true });
      await writeFile(join(output, file), stored, { flag: 'wx' });
      nativeArtifacts[name] = { file, compressed, bytes: bytes.length, sha256: sha(bytes), storedBytes: stored.length, storedSha256: sha(stored) };
    }
  }
  await writeFile(join(output, 'index.json'), JSON.stringify({ mode, scope: report.scope, artifacts, sources, nativeArtifacts }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ gpuFiles: entries.length, nativeFiles: Object.keys(nativeArtifacts).length,
    sources: selectedSources.length, rawBytes: bytesRead,
    storedBytes: entries.reduce((n, e) => n + e.stored.length, 0) + Object.values(nativeArtifacts).reduce((n, e) => n + e.storedBytes, 0) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  pack(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
