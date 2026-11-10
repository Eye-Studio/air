import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useSolarGlobalSupportStep } from '../tools/candidates/solar-global-support-step.mjs';

const h = await loadRayTransport('specular'), range = h.builder.functionRange;
const graph = h.manifest.buildSpecularTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray), {
  maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  cloudTransport: false, orbitalGeometry: false, reliefSourceCapability: 'single-point-v3',
  pointSampleFusion: true, reliefDirectionalBounds: true, solarParentDirectionalBounds: true,
});
const source = graph.files['specular-solar-lighting.wgsl'];

test('global support fallback preserves fields, root limits and overlap retry', () => {
  const candidate = useSolarGlobalSupportStep(source, range);
  for (const name of ['globalReliefField', 'globalReliefTraceSample', 'pointFusionDistance', 'opticalDepthToSun']) {
    assert.equal(range(candidate, name).text, range(source, name).text, name);
  }
  const fn = range(candidate, 'intersectGlobalReliefDistance').text;
  assert.match(fn, /max\(rate, globalRelief\[6\] \* rdLen\)/);
  assert.match(fn, /f > 0\.05/);
  assert.match(fn, /abs\(f\) \/ globalSupportRate > globalSupportReach/);
  for (const line of ['let stepLimit = 1024;', 'var tNext = min(t + stepT, tExit);',
    'abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001', 'retryConservative = true;']) {
    assert.ok(fn.includes(line), line);
  }
  assert.throws(() => useSolarGlobalSupportStep(candidate, range));
  assert.throws(() => useSolarGlobalSupportStep(source.replace('trace.z / rdLen', 'trace.z'), range));
});

test('actual complete Solar candidate passes Naga (not runtime or cost acceptance)', () => {
  const checked = spawnSync('native/target/debug/wgsl-validate.exe', [], {
    input: useSolarGlobalSupportStep(source, range), encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  assert.ifError(checked.error); assert.equal(checked.status, 0, checked.stderr);
});

test('all actual graph modules with the canonical root support the same guarded step', () => {
  let changed = 0;
  for (const [name, code] of Object.entries(graph.files)) {
    if (!code.includes('fn intersectGlobalReliefDistance(')) continue;
    const candidate = useSolarGlobalSupportStep(code, range);
    const checked = spawnSync('native/target/debug/wgsl-validate.exe', [], {
      input: candidate, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(checked.error); assert.equal(checked.status, 0, name + ': ' + checked.stderr); changed++;
  }
  assert.ok(changed >= 3);
});
