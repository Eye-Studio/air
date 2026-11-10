import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSolarWorkSource } from '../tools/solar-work-source.mjs';
import { createSolarRootStateSource } from '../tools/solar-root-state-source.mjs';

const h = await loadRayTransport('specular'), range = h.builder.functionRange;
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const graph = h.manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, orbitalGeometry: false, reliefSourceCapability: 'single-point-v3',
  pointSampleFusion: true, reliefDirectionalBounds: true, solarParentDirectionalBounds: true });
const counted = createSolarWorkSource(graph.files['specular-solar-lighting.wgsl'], range);
const options = { targets: [[350, 273], [412, 251]], width: 512, height: 320 };

test('targeted root state uses the same buffer tail and classifies every return without changing result expressions', () => {
  const source = createSolarRootStateSource(counted, range, options);
  assert.equal((source.match(/@group\(3\)/g) || []).length, 1);
  assert.equal((range(source, 'intersectGlobalReliefDistance').text.match(/return solarRootFinish\(/g) || []).length, 9);
  for (let reason = 1; reason <= 9; reason++) assert.match(source, new RegExp(`, ${reason}u, solarWorkIterations\\)`));
  for (const name of ['globalReliefTraceSample', 'opticalDepthToSun', 'integrateAtmosphereSegment', 'specularSolarLight']) {
    assert.equal(range(source, name).text, range(counted, name).text, name);
  }
  assert.match(source, /163840u \+ solarRootTarget \* 24u \+ sample \* 2u/);
  assert.match(source, /sample < 12u/); assert.match(source, /solarRootEvent \+ 1u < arrayLength/);
  assert.match(source, /fn solarRootFinish[\s\S]*return result;/);
  const fn = range(source, 'intersectGlobalReliefDistance').text;
  for (const line of ['let stepT = min(abs(f) / rate * factor, trace.z / rdLen);',
    'var tNext = min(t + stepT, tExit);', 'let fNext = nextTrace.x;', 'trace = nextTrace;']) assert.ok(fn.includes(line));
});

test('unsupported target sets and repeated transformations reject before GPU allocation', () => {
  for (const targets of [null, [], [[0, 0], [0, 0]], [[512, 0]], [[0, -1]], [[1.5, 0]], new Array(9).fill([1, 1])]) {
    assert.throws(() => createSolarRootStateSource(counted, range, { ...options, targets }));
  }
  assert.throws(() => createSolarRootStateSource(counted, range, { ...options, width: Infinity }));
  assert.throws(() => createSolarRootStateSource(graph.files['specular-solar-lighting.wgsl'], range, options));
  assert.throws(() => createSolarRootStateSource(createSolarRootStateSource(counted, range, options), range, options));
});

test('actual targeted dry source passes existing Naga without ordinary pipeline acceptance',
  { skip: !existsSync('native/target/debug/wgsl-validate.exe') }, () => {
    const checked = spawnSync('native/target/debug/wgsl-validate.exe', [], {
      input: createSolarRootStateSource(counted, range, options), encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(checked.error); assert.equal(checked.status, 0, checked.stderr);
  });
