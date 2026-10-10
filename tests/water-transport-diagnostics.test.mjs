import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { expandWaterSecondaryGeometry, WATER_SECONDARY_STATUS } from '../shaders/webgpu/water-secondary-geometry.mjs';

const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../engine/water/gpu-packet.js', import.meta.url), 'utf8'), context);
const packet = context.window.EngineWaterGpuPacket;
const body = {
  mode: 'surface-waves', baseLevel: 0, lakeRadius: 100,
  transform: {
    origin: { x: 6371000, y: 0, z: 0 },
    east: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, south: { x: 0, y: 0, z: 1 },
  },
  medium: { ior: 1.333, absorptionPerMeter: [0.1, 0.03, 0.01] },
};
const origin = { x: 6371001, y: 2, z: 3 };

test('diagnostic packet defaults to zero and changes only the reserved mode word', () => {
  const ordinary = packet.pack([body], origin);
  assert.equal(ordinary.length, 32);
  assert.equal(ordinary[2], 0);
  for (const diagnosticMode of [0, 1, 2]) {
    const actual = packet.pack([{ ...body, diagnosticMode }], origin);
    assert.equal(actual[2], diagnosticMode);
    for (let i = 0; i < ordinary.length; i++) if (i !== 2) assert.equal(actual[i], ordinary[i]);
  }
  assert.equal(packet.packDisabled()[2], 0);
});

test('diagnostic packet rejects invalid or ambiguous modes', () => {
  for (const diagnosticMode of [-1, 3, 0.5, '1', NaN, Infinity, true]) {
    assert.throws(() => packet.pack([{ ...body, diagnosticMode }], origin), /diagnosticMode/);
  }
});

test('legacy supplied-hit reference reproduces the original wrong-medium defect', () => {
  // A supplied accepted interface error below the shader's 0.5mm bound.
  // This is a diagnosed current defect, not intended physical behavior.
  const actual = expandWaterSecondaryGeometry({
    interfacePos: [0, 0.0002, 0], rd: [0, -1, 0], inWater: true,
    ior: 1.333, radius: 100, waveT: 0.00019, waveNormal: [0, 1, 0],
  });
  assert.equal(actual.leaves[0].status, WATER_SECONDARY_STATUS.SKY);
  assert.ok(actual.leaves[0].ro[1] > 0, 'reflection has ended above the horizontal surface');
  assert.ok(actual.leaves[0].weight > 0, 'spurious Fresnel branch carries radiance');
  assert.ok(actual.leaves[0].waterPath > 0, 'known water leg was already accounted before repeated entry');
});

const { builder, result } = await loadRayTransport('direct');
const composeSource = result.files['direct-compose.wgsl'];
test('diagnostics run only after the water guard and preserve the ordinary shader body', () => {
  const compose = builder.functionRange(composeSource, 'directStageCompose').text;
  const waterGuard = compose.indexOf('if (pixel.base.modeWater > 0.5)');
  const diagnosticGuard = compose.indexOf('if (waterSurface[2] > 0.5)');
  assert.ok(waterGuard >= 0 && diagnosticGuard > waterGuard);
  assert.match(compose, /return attenuatePrimaryWater\(pixel.base.camPos, pixel.base.primaryHit, color\)/);
  assert.equal(result.manifest.bytesPerPixel, 816);
});

test('status visualization uses actual descendant statuses and both physical weights', () => {
  const diagnostics = builder.functionRange(composeSource, 'directWaterDiagnostics').text;
  assert.match(diagnostics, /weight \* leaf.weight \* directWaterStatusColor\(leaf.status\)/);
  assert.match(diagnostics, /parent.rayCount/);
  const launch = builder.functionRange(composeSource, 'directWaterLaunchWrongMedium').text;
  assert.match(launch, /waterSecondaryLaunch\(pos, inWater\)/);
  assert.match(launch, /if \(launch.w < 0.5\) \{ return 1.0; \}/);
  assert.match(launch, /waterWaveSample\(local.xz\)/);
  assert.match(launch, /inWater && residual >= 0.0/);
  assert.match(launch, /!inWater && residual <= 0.0/);
});

test('browser diagnostics are confined to local Lake QA and expose checked states', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const setup = app.slice(app.indexOf('function setupWaterTransportDiagnostics()'), app.indexOf('function resolvePrecisionQAMaterialDebug'));
  assert.match(setup, /if \(!precisionQA \|\| !precisionQAView.startsWith\('lake-'\)\) return/);
  assert.match(setup, /aria-pressed/);
  assert.match(setup, /waterTransportDiagnosticsStatus/);
  assert.match(app, /waterBodies: waterDiagnosticMode === 0 \? waterBodies/);
});
