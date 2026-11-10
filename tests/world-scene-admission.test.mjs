import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
const pipelines = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');

test('world-free renderer rejects world topology before frame mutation or encoder creation', () => {
  const start = rhi.indexOf('if (!worldGeometry && nextFrame.gravityBodyRadius');
  const end = rhi.indexOf('frame = nextFrame;', start);
  assert.ok(start > 0 && end > start);
  const guard = new Function('nextFrame', 'worldGeometry', rhi.slice(start, end));
  guard({ gravityBodyRadius: 0 }, false);
  for (const radius of [undefined, null, NaN, Infinity, -1, 0.1, 6371000]) {
    assert.throws(() => guard({ gravityBodyRadius: radius }, false), /recreate the renderer/);
    guard({ gravityBodyRadius: radius }, true);
  }
  assert.ok(end < rhi.indexOf('device.createCommandEncoder()', end));
});

test('Lab specialization cannot disable world scenes; full baseline is loopback QA only', () => {
  const prefix = app.slice(app.indexOf('const precisionQAView ='), app.indexOf('const precisionQAFrameTimes ='));
  const expression = app.match(/worldGeometry: ([^\n]+),/)[1];
  for (const [hostname, search, forced] of [
    ['localhost', '?qa=lab-front&worldGeometry=full', true],
    ['airengine.tech', '?qa=lab-front&worldGeometry=full', false],
    ['localhost', '?worldGeometry=full', false],
    ['localhost', '?qa=lab-front&worldGeometry=off', false],
  ]) {
    const ctx = { URLSearchParams, location: { hostname, search } };
    vm.runInNewContext(prefix + '\nthis.forced = forceWorldGeometry;', ctx);
    assert.equal(ctx.forced, forced);
    const capability = new Function('sceneMode', 'forceWorldGeometry', `return ${expression}`);
    assert.equal(capability('lab-room', ctx.forced), forced);
    for (const scene of ['earth', 'orbit', 'lake']) assert.equal(capability(scene, ctx.forced), true);
  }
});

test('RHI and all Pro shader families receive the same world capability', () => {
  assert.match(rhi, /typeof worldGeometry !== 'boolean'/);
  assert.match(pipelines, /typeof worldGeometry !== 'boolean'/);
  assert.match(rhi, /createWebGPUProRenderPipelines\(device, \{[\s\S]*?worldGeometry,/);
assert.match(pipelines, /transports\[id\]\.build\(ray, \{ maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, glassSkyStage, globalRelief, cooperativeAtmosphere, cloudTransport: bank.cloudTransport, proPrimarySkyMiss, reliefDirectionalBounds,\s*solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false,\s*reliefSourceCapability: bank.reliefSourceCapability,\s*globalSupportStep: globalSupportStep && pointSampleFusion && bank\.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false,\s*pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false \}\)/);
  assert.match(pipelines, /buildRayPassWGSL\(ray, effectivePass, \{\s*maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, globalRelief,/);
});

test('directional relief capability snapshots the dry world-relief default and strictly validates explicit booleans', () => {
  const start = pipelines.indexOf('    const { reliefDirectionalBounds =');
  const end = pipelines.indexOf('    if (typeof proPrimarySkyMiss', start);
  assert.ok(start >= 0 && end > start);
  const declarationAndGuard = pipelines.slice(start, end);
  assert.match(declarationAndGuard, /^    const \{ reliefDirectionalBounds = globalRelief && worldGeometry && !primaryWater \} = options;/);
  const snapshot = new Function('options', 'globalRelief', 'worldGeometry', 'primaryWater',
    'const DIRECT_TRANSPORT_STAGES = [];\n' + declarationAndGuard + '\nreturn () => reliefDirectionalBounds;');
  for (const globalRelief of [false, true]) for (const worldGeometry of [false, true]) for (const primaryWater of [false, true]) {
    const expected = globalRelief && worldGeometry && !primaryWater;
    for (const options of [{}, { reliefDirectionalBounds: undefined }]) {
      const captured = snapshot(options, globalRelief, worldGeometry, primaryWater);
      assert.equal(captured(), expected);
      options.reliefDirectionalBounds = !expected;
      assert.equal(captured(), expected, 'later option mutation cannot change the captured capability');
    }
    assert.equal(snapshot({ reliefDirectionalBounds: false }, globalRelief, worldGeometry, primaryWater)(), false);
    if (globalRelief && worldGeometry) {
      assert.equal(snapshot({ reliefDirectionalBounds: true }, globalRelief, worldGeometry, primaryWater)(), true);
    } else {
      assert.throws(() => snapshot({ reliefDirectionalBounds: true }, globalRelief, worldGeometry, primaryWater), /Directional relief capability/);
    }
  }
  for (const value of [null, 0, 1, 'true', 'false', [], {}, NaN]) {
    assert.throws(() => snapshot({ reliefDirectionalBounds: value }, true, true, false), /Directional relief capability/);
  }
});
