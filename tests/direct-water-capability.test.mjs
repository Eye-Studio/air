import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, source, ray, manifest } = await loadRayTransport('direct');
const normal = builder.generateDirectContinuations(source);
const opaque = builder.generateDirectContinuations(source, { primaryWater: false });

test('default transmission preserves every existing stage byte and record ABI', () => {
  const explicit = builder.generateDirectContinuations(source, { primaryWater: true });
  assert.deepEqual(explicit.files, normal.files);
  assert.equal(opaque.manifest.bytesPerPixel, normal.manifest.bytesPerPixel);
  assert.deepEqual(opaque.manifest.layouts, normal.manifest.layouts);
});

test('opaque prepare differs only by the unreachable primary-water branch', () => {
  const full = builder.functionRange(normal.helpersWGSL, 'directStagePrepare').text;
  const reduced = builder.functionRange(opaque.helpersWGSL, 'directStagePrepare').text;
  const start = full.indexOf('  if (hit.isWater > 0.5) {');
  const end = full.indexOf('  if (hit.isRing > 0.5) {', start);
  assert.ok(start >= 0 && end > start);
  assert.equal(reduced, full.slice(0, start) + full.slice(end));
  assert.doesNotMatch(reduced, /traceWaterSecondaryGeometry|modeWater = 1/);
  for (const name of ['directStageLight', 'directLightLeaf', 'directStageCompose']) {
    assert.equal(builder.functionRange(opaque.helpersWGSL, name).text,
      builder.functionRange(normal.helpersWGSL, name).text);
  }
});

test('production selector removes water geometry only for explicit water-free topology', () => {
  const full = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32 });
  const reduced = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, primaryWater: false });
  assert.match(full.files['direct-prepare.wgsl'], /fn traceWaterSecondaryGeometry\(/);
  assert.doesNotMatch(reduced.files['direct-prepare.wgsl'], /fn traceWaterSecondaryGeometry\(/);
  assert.ok(reduced.files['direct-prepare.wgsl'].length < full.files['direct-prepare.wgsl'].length);
  const pipelineSource = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  assert.match(pipelineSource, /transports\[id\]\.build\(ray, \{ maxSpheres, worldGeometry, orbitalGeometry, primaryWater, lineLighting, glassSkyStage, globalRelief, cooperativeAtmosphere, cloudTransport: bank.cloudTransport, proPrimarySkyMiss, reliefDirectionalBounds,\s*solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false,\s*reliefSourceCapability: bank.reliefSourceCapability,\s*globalSupportStep: globalSupportStep && pointSampleFusion && bank\.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false,\s*pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false \}\)/);
});

test('water capability is independent of ring transmission and rejects later water before encoder work', () => {
  const rhi = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = rhi.indexOf('      beginFrame(nextFrame) {') + '      beginFrame(nextFrame) {'.length;
  const end = rhi.indexOf('        frame = nextFrame;', start);
  assert.ok(end > start);
  const guard = new Function('nextFrame', 'primaryWater', 'primaryTransmission',
    `const disposed=false, encoder=null, worldGeometry=true, orbitalGeometry=true, cloudTransport=true; ${rhi.slice(start, end)}`);
  guard({ gravityBodyRadius: 6371000, waterBodies: [] }, false, true);
  assert.throws(() => guard({ gravityBodyRadius: 6371000, waterBodies: [{}] }, false, true), /primary water/);
  guard({ gravityBodyRadius: 6371000, waterBodies: [{}] }, true, true);
  assert.match(app, /primaryWater: waterBodies\.length > 0 \|\| forcePrimaryTransmission/);
  assert.match(rhi, /createWebGPUProRenderPipelines\(device, \{[\s\S]*?primaryWater,/);
});

test('ambiguous capability cannot silently remove primary water', () => {
  for (const value of [null, 0, 1, 'false', [], {}]) {
    assert.throws(() => builder.generateDirectContinuations(source, { primaryWater: value }), /must be boolean/);
    assert.throws(() => manifest.buildDirectTransportWGSL(ray, { primaryWater: value }), /must be boolean/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('opaque world and world-free direct graphs validate in Naga, not GPU acceptance', {
  skip: !validator || !existsSync(validator),
}, () => {
  for (const worldGeometry of [true, false]) {
    const graph = manifest.buildDirectTransportWGSL(ray, { maxSpheres: 32, primaryWater: false, worldGeometry });
    for (const [name, code] of Object.entries(graph.files)) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${name} world=${worldGeometry}: ${result.stderr}${result.stdout}`);
    }
  }
});
