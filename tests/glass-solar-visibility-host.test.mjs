import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('shared manifest selects visibility only explicitly and keeps dry/wet/sky dispatch agreement', async () => {
  const { ray, manifest } = await loadRayTransport('glass');
  for (const primaryWater of [false, true]) for (const glassSkyStage of [false, true]) {
    if (primaryWater && glassSkyStage) continue;
    const params = { maxSpheres: 1, primaryWater, glassSkyStage, worldGeometry: true, globalRelief: false, cloudTransport: false };
    const baseline = manifest.getGlassTransportStages(params);
    assert.equal(manifest.getGlassTransportStages({ ...params, glassSolarVisibilityStage: false }), baseline);
    for (const enabled of [false, true]) {
      const selected = { ...params, glassSolarVisibilityStage: enabled };
      const stages = manifest.getGlassTransportStages(selected);
      const graph = manifest.buildGlassTransportWGSL(ray, selected);
      assert.deepEqual(Object.keys(graph.files), Array.from(stages, stage => stage.file));
      const index = stages.findIndex(stage => stage.id === 'glassSolarVisibility');
      assert.equal(index >= 0, enabled);
      if (enabled) {
        assert.equal(stages[index + 1].id, 'glassSolarLighting');
        assert.equal(stages[index].workgroupsZ, primaryWater ? 12 : 3);
        assert.equal(stages[index].readonly, false);
        assert.equal(graph.manifest.bytesPerPixel, primaryWater ? 3024 : 1104);
      }
    }
  }
  for (const value of [null, 1, '1']) {
    assert.throws(() => manifest.getGlassTransportStages({ glassSolarVisibilityStage: value }), /boolean/);
  }
});

test('browser option reaches graph construction only through loopback precision QA', () => {
  assert.match(read('rhi/webgpu.js'), /glassSolarVisibilityStage = false/);
  assert.match(read('rhi/webgpu.js'), /\n      glassSolarVisibilityStage,/);
  const pro = read('rhi/webgpu-pro-pipelines.js');
  assert.match(pro, /getGlassTransportStages\(\{primaryWater, glassSkyStage, glassSolarVisibilityStage\}\)/);
  assert.match(pro, /transports\[id\]\.build\(ray, \{[^\n]+glassSolarVisibilityStage/);
  const app = read('env/browser/app.js');
  assert.match(app, /glassSolarVisibilityStage: precisionQA && framePerfEnabled\s+&& new URLSearchParams\(location.search\).get\('glassSolarVisibility'\) === '1'/);
});

test('native exporter shares the opt-in stage matrix and rejects malformed policy', () => {
  const out = mkdtempSync(join(tmpdir(), 'air-glass-visibility-'));
  const run = value => spawnSync(process.execPath, ['native/tools/assemble-shaders.mjs', '--out-dir', out], {
    cwd: new URL('..', import.meta.url), windowsHide: true, encoding: 'utf8', timeout: 180000,
    env: { ...process.env, AIR_GLASS_SOLAR_VISIBILITY_STAGE: value, AIR_GLASS_SKY_STAGE: '1' },
  });
  try {
    const result = run('1');
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const catalog = JSON.parse(readFileSync(join(out, 'ray-native-profiles.json'), 'utf8'));
    let found = 0;
    for (const profile of catalog.profiles) for (const graph of profile.graphs) {
      if (graph.id !== 'glass') continue;
      const ids = graph.stages.map(stage => stage.id), index = ids.indexOf('glassSolarVisibility');
      assert.ok(index >= 0, profile.id);
      assert.equal(ids[index + 1], 'glassSolarLighting'); found++;
    }
    assert.ok(found > 1);
    const bad = run('true');
    assert.notEqual(bad.status, 0); assert.match(bad.stderr, /AIR_GLASS_SOLAR_VISIBILITY_STAGE/);
    assert.match(read('native/build.rs'), /rerun-if-env-changed=AIR_GLASS_SOLAR_VISIBILITY_STAGE/);
    assert.match(read('native/src/gfx/frame_profile.rs'), /"glassSolarVisibility" => Some\(6\)/);
  } finally {
    const absolute = resolve(out), prefix = resolve(tmpdir()) + sep + 'air-glass-visibility-';
    if (!absolute.startsWith(prefix)) throw Error('Unsafe temporary cleanup path');
    rmSync(absolute, { recursive: true, force: true });
  }
});
