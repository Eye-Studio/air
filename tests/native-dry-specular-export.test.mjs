import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDrySpecular } from '../native/tools/compact-dry-specular.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));

test('native Lab dry-source side bank exactly shares factory equations, ABI and canonical sources', async t => {
  const output = mkdtempSync(join(tmpdir(), 'air-native-dry-specular-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const flag of ['AIR_LOCAL_SHADOW_QUERIES', 'AIR_PRIMARY_SKY_QUERIES',
    'AIR_PRIMARY_SOLAR_QUERIES', 'AIR_GLASS_SKY_STAGE', 'AIR_SECONDARY_TRANSPORT_ORIGINS']) delete env[flag];
  const result = spawnSync(process.execPath, ['native/tools/assemble-shaders.mjs', '--out-dir', output], {
    cwd: root, env, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const catalog = JSON.parse(readFileSync(join(output, 'ray-native-profiles.json'), 'utf8'));
  const lab = catalog.profiles.find(profile => profile.id === 'lab');
  const canonical = lab.graphs.find(graph => graph.id === 'specular');
  const dry = lab.graphs.find(graph => graph.id === 'specular-dry-source');
  const compact = lab.graphs.find(graph => graph.id === 'specular-dry-compact');
  assert.deepEqual(dry.params, { ...lab.params, dryWaterSource: true });
  const h = await loadRayTransport('specular');
  const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
  const shared = h.manifest.buildSpecularTransportWGSL(ray, lab.params);
  const dryShared = h.manifest.buildSpecularTransportWGSL(ray, dry.params);
  const compactShared = compactDrySpecular(dryShared, { params: dry.params, builder: h.builder });
  assert.equal(compact.dryCompactBase, true);
  assert.equal(compact.bytesPerPixel, 256);
  assert.deepEqual(compact.params, dry.params);
  assert.deepEqual(compact.manifest, plain(compactShared.manifest));
  assert.equal(canonical.bytesPerPixel, 384);
  assert.equal(dry.bytesPerPixel, 384);
  assert.equal(dry.stages.length, 5);
  assert.deepEqual(dry.manifest, plain(dryShared.manifest));
  assert.deepEqual(dry.manifest, canonical.manifest);
  assert.deepEqual(dry.stageOrder, canonical.stageOrder);
  const sourceIndex = readFileSync(join(output, 'ray-native-profiles.rs'), 'utf8');
  for (const [graph, expected] of [[canonical, shared], [dry, dryShared], [compact, compactShared]]) {
    for (const stage of graph.stages) {
      const name = stage.file.split('/').at(-1);
      const source = readFileSync(join(output, stage.file), 'utf8');
      assert.equal(source, expected.files[name], `${graph.id}/${name}`);
      assert.ok(sourceIndex.includes(JSON.stringify(stage.file)), `Embedded source ${stage.file}`);
      assert.equal(stage.workgroupsZ ?? 1, 1);
      if (graph !== canonical) {
        assert.ok(stage.file.startsWith(`ray-profiles/lab/${graph === dry ? 'android-dry-specular' : 'android-dry-compact'}/`));
        assert.doesNotMatch(source, /fn waterWaveSample\(|fn queryWaterSurface\(/);
      }
    }
  }
  for (const profile of catalog.profiles.filter(profile => profile.id !== 'lab')) {
    assert.equal(profile.graphs.some(graph => graph.id === dry.id), false);
    assert.equal(profile.graphs.some(graph => graph.id === compact.id), false);
  }
  // Invalid source capability requests must fail, rather than silently select dry.
  assert.throws(() => h.manifest.buildSpecularTransportWGSL(ray,
    { ...dry.params, primaryWater: true }), /primaryWater=false/);
  assert.throws(() => h.manifest.buildSpecularTransportWGSL(ray,
    { ...lab.params, dryWaterSource: 1 }), /boolean/);
});
