import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const root = fileURLToPath(new URL('..', import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));

test('native split-color side bank exports exact shared fixed-binding graph without mutating canonical sources', async t => {
  const out = mkdtempSync(join(tmpdir(), 'air-native-split-color-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ['AIR_LOCAL_SHADOW_QUERIES', 'AIR_PRIMARY_SKY_QUERIES', 'AIR_PRIMARY_SOLAR_QUERIES',
    'AIR_GLASS_SKY_STAGE', 'AIR_SECONDARY_TRANSPORT_ORIGINS']) delete env[key];
  const run = spawnSync(process.execPath, ['native/tools/assemble-shaders.mjs', '--out-dir', out], {
    cwd: root, env, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const catalog = JSON.parse(readFileSync(join(out, 'ray-native-profiles.json'), 'utf8'));
  const lab = catalog.profiles.find(profile => profile.id === 'lab');
  const graph = lab.graphs.find(graph => graph.id === 'specular-split-color');
  assert.deepEqual(graph.params, { ...lab.params, dryWaterSource: true, specularStorage: 'split-color-v1' });
  assert.equal(graph.layoutKind, 'split-color-v1');
  assert.equal(graph.fixedBindingBytes, 4194304);
  assert.equal(graph.capacity, 16384);
  assert.equal(graph.bytesPerPixel, undefined);
  assert.equal(graph.recordType, undefined);
  for (const key of ['layoutKind', 'specularStorage', 'fixedBindingBytes', 'capacity', 'banks', 'stageOwnership']) {
    assert.deepEqual(graph[key], graph.manifest[key], `Host/source contract mirror ${key}`);
  }
  const h = await loadRayTransport('specular');
  const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
  const expected = h.manifest.buildSpecularTransportWGSL(ray, graph.params);
  assert.deepEqual(graph.manifest, plain(expected.manifest));
  assert.deepEqual(graph.banks.map(({ offset, stride, count }) => ({ offset, stride, count })), [
    { offset: 0, stride: 80, count: 16384 }, { offset: 1310720, stride: 160, count: 16384 },
    { offset: 3932160, stride: 16, count: 16384 },
  ]);
  const index = readFileSync(join(out, 'ray-native-profiles.rs'), 'utf8');
  assert.equal(graph.stages.length, 5);
  for (const stage of graph.stages) {
    assert.ok(stage.file.startsWith('ray-profiles/lab/split-color/'));
    assert.ok(index.includes(JSON.stringify(stage.file)), `Embedded fixed-bank source ${stage.file}`);
    const source = readFileSync(join(out, stage.file), 'utf8');
    assert.equal(source, expected.files[stage.file.split('/').at(-1)]);
    assert.equal(stage.entryPoint, 'specularMain');
    assert.equal(stage.workgroupsZ ?? 1, 1);
  }
  // Existing native canonical and dry384 banks continue to use their original
  // shared factories; neither may inherit fixed-layout metadata or source edits.
  for (const id of ['specular', 'specular-dry-source']) {
    const canonical = lab.graphs.find(item => item.id === id);
    const factory = h.manifest.buildSpecularTransportWGSL(ray, canonical.params ?? lab.params);
    assert.equal(canonical.bytesPerPixel, 384);
    assert.equal(canonical.layoutKind, undefined);
    assert.deepEqual(canonical.manifest, plain(factory.manifest));
    for (const stage of canonical.stages) {
      assert.equal(readFileSync(join(out, stage.file), 'utf8'), factory.files[stage.file.split('/').at(-1)]);
    }
  }
  for (const profile of catalog.profiles.filter(item => item.id !== 'lab')) {
    assert.equal(profile.graphs.some(item => item.id === graph.id), false);
  }
});
