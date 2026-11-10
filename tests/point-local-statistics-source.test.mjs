import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { usePointLocalStatistics } from '../tools/research/point-local-statistics-source.mjs';
const h = await loadRayTransport('direct');
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
  primaryWater: false, cloudTransport: false, lineLighting: false,
  reliefSourceCapability: 'single-point-v3', pointSampleFusion: true,
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true };
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const graphs = Object.fromEntries(['Direct', 'Specular'].map(name => [name, h.manifest['build' + name + 'TransportWGSL'](ray, params)]));
test('candidate replaces only canonical 4x4 reduction and authenticates the table at the header', () => {
  const source = graphs.Specular.files['specular-solar-lighting.wgsl'];
  const after = usePointLocalStatistics(source, h.builder.functionRange);
  const local = h.builder.functionRange(source, 'pointFusionLocalTrace').text;
  const changed = h.builder.functionRange(after, 'pointFusionLocalTrace').text;
  const suffix = local.slice(local.indexOf('  // Bilinear derivatives'));
  assert.equal(changed.slice(changed.indexOf('  // Bilinear derivatives')), suffix);
  assert.match(after, /fn pointStatsOriginalHeaderOk/); assert.match(after, /8123457\.0/);
  assert.doesNotMatch(changed, /for \(var y = 0u/);
  assert.throws(() => usePointLocalStatistics(after, h.builder.functionRange));
  assert.throws(() => usePointLocalStatistics(source.replace(local,
    local.replace('  // Bilinear derivatives', '  // changed')), h.builder.functionRange));
});
const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL('../native/target/debug/wgsl-validate'
  + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
test('candidate actual shader closures validate with Naga without claiming GPU acceptance',
  { skip: existsSync(validator) ? false : 'Build Naga validator' }, () => {
    const sources = Object.values(graphs).flatMap(g => Object.values(g.files));
    for (const id of ['trace', 'atmosphere']) sources.push(h.manifest.buildRayPassWGSL(ray, id, params));
    for (const source of sources) {
      const result = spawnSync(validator, [], { input: usePointLocalStatistics(source, h.builder.functionRange), encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    }
  });
