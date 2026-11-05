import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTerrainPrimaryCostFixture } from '../tools/terrain-primary-cost-fixture.mjs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createTerrainPrimaryConsumerWGSL } from '../shaders/webgpu/terrain-primary-consumer.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const options = { width: 48, height: 27, cells: 16, spacing: 4 };
const fixture = await createTerrainPrimaryCostFixture(options);
const axes = ['x', 'y', 'z'];

test('cost input is a loaded geographic DEM mesh on the requested real lattice', () => {
  const { patch, terrain } = fixture, { mesh, frame, grid } = patch;
  const relief = decodeGlobalRelief(readFileSync(new URL(
    '../assets/world/terrain/global/relief-10min.airdem', import.meta.url)));
  assert.equal(patch.anchor.lat, 23);
  assert.equal(patch.anchor.lon, 0);
  assert.equal(patch.verticalDatum.input, 'egm2008-orthometric');
  assert.equal(grid.cells, 16);
  assert.equal(grid.spacing, 4);
  assert.equal(mesh.vertexCount, 17 ** 2);
  assert.equal(mesh.triangleCount, 16 ** 2 * 2);
  assert.equal(mesh.positions.length, mesh.vertexCount * 3);
  assert.equal(mesh.indices.length, mesh.triangleCount * 3);
  const heights = [];
  for (let j = 0; j <= 16; j++) for (let i = 0; i <= 16; i++) {
    const n = j * 17 + i, [x, y, z] = mesh.positions.slice(n * 3, n * 3 + 3);
    assert.equal(x, -32 + i * 4);
    assert.equal(z, -32 + j * 4);
    heights.push(y);
    const p = axes.map(a => frame.origin[a] + x * frame.east[a] + y * frame.up[a] + z * frame.south[a]);
    const r = Math.hypot(...p);
    const lat = Math.asin(p[1] / r) * 180 / Math.PI;
    const lon = Math.atan2(p[0], p[2]) * 180 / Math.PI;
    assert.ok(Math.abs(r - patch.body.radius - relief.sampleHeight(lat, lon)) < 1e-6);
    assert.equal(terrain[32 + n], Math.fround(y));
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 1e-4, 'real DEM must not be flattened');
  assert.deepEqual(terrain.slice(0, 8), [1, 1, 16, 4, -32, 32, -32, 32]);
  assert.equal(terrain.length, 32 + 17 ** 2);
  assert.ok(mesh.indices.every(index => Number.isInteger(index) && index >= 0 && index < mesh.vertexCount));
});

test('production Trace and consumer retain ordinary banks without diagnostic rewrites', async () => {
  const transport = await loadRayTransport('specular');
  const canonical = transport.manifest.buildRayPassWGSL(transport.ray, 'trace',
    { maxSpheres: 32, globalRelief: true, worldGeometry: true });
  assert.equal(fixture.canonical, canonical);
  assert.equal(fixture.candidate, createTerrainPrimaryConsumerWGSL(canonical,
    transport.window.EngineWgslModuleSelector));
  for (const source of [fixture.canonical, fixture.candidate]) {
    assert.doesNotMatch(source, /queryCounts|atomicAdd|@group\(3\)|diagnosticOriginal/);
    for (let bank = 0; bank < 4; bank++) {
      assert.match(source, new RegExp(`var gbufHit${bank}: texture_storage_2d<${bank ? 'rgba16float' : 'rgba32float'}, write>`));
    }
  }
  assert.equal(fixture.queryInstrumentation, false);
  assert.equal(fixture.distanceAllowanceMeters, 1e-4);
  assert.equal(fixture.normalAllowance, 2e-4);
  assert.equal(fixture.colorAllowance, .002);
});

test('camera resolution, source-relative clearance and datum altitude match the frame ABI', () => {
  const { projectionOptions: p, fields, uniforms, cameraUniforms, patch } = fixture;
  assert.deepEqual(p.view, { width: 48, height: 27, eyeOffsetX: 0, framebufferWidth: 48, framebufferHeight: 27 });
  assert.equal(p.far, null);
  assert.equal(p.depthMode, 'reverse');
  assert.equal(fixture.cameraByteLength, cameraUniforms.length * 4);
  assert.equal(fixture.cameraByteLength, fields.length * 16);
  const resolution = fields.indexOf('resolutionEyeTime') * 4;
  assert.deepEqual(cameraUniforms.slice(resolution, resolution + 4), [48, 27, 0, 0]);
  assert.deepEqual(uniforms.slice(resolution, resolution + 4), [48, 27, 0, 0]);
  const offset = fields.indexOf('bodyCenterRadius') * 4;
  assert.deepEqual(uniforms.slice(offset, offset + 3), p.camera.position.map(v => -v));
  assert.equal(uniforms[offset + 3], Math.hypot(...p.camera.position) - patch.body.radius);
  assert.ok(uniforms[offset + 3] > 300);
  axes.forEach((axis, i) => {
    assert.equal(p.camera.position[i], patch.frame.origin[axis] + 1.75 * patch.frame.up[axis]);
    assert.equal(fixture.terrain[10 + i], Math.fround(patch.frame.origin[axis] - p.camera.position[i]));
  });
  const center = ((options.cells / 2) * (options.cells + 1) + options.cells / 2) * 3;
  assert.ok(Math.abs(patch.mesh.positions[center + 1]) < 1e-8);
});

test('small cost inputs generate deterministically without sharing mutable output', async () => {
  const repeat = await createTerrainPrimaryCostFixture(options);
  assert.deepEqual(repeat, fixture);
  assert.notEqual(repeat.patch.mesh.positions, fixture.patch.mesh.positions);
  const alternate = await createTerrainPrimaryCostFixture({ width: 19, height: 11, cells: 2, spacing: 2 });
  assert.equal(alternate.patch.mesh.vertexCount, 9);
  assert.deepEqual(alternate.patch.frame.origin, fixture.patch.frame.origin);
  assert.deepEqual(alternate.projectionOptions.camera.position, fixture.projectionOptions.camera.position);
  const at = alternate.fields.indexOf('resolutionEyeTime') * 4;
  assert.deepEqual(alternate.cameraUniforms.slice(at, at + 2), [19, 11]);
});

test('unbounded, nondyadic and malformed parameters reject before expensive generation', async () => {
  for (const key of ['width', 'height']) for (const value of [0, -1, 1.5, 1025, Infinity, NaN, '32', null]) {
    await assert.rejects(createTerrainPrimaryCostFixture({ ...options, [key]: value }), RangeError);
  }
  for (const cells of [0, 1, 3, 15, 257, 512, 2.5, NaN, '16', null]) {
    await assert.rejects(createTerrainPrimaryCostFixture({ ...options, cells }), RangeError);
  }
  for (const spacing of [0, -1, .125, 65, Infinity, NaN, '4', null]) {
    await assert.rejects(createTerrainPrimaryCostFixture({ ...options, spacing }), RangeError);
  }
  await assert.rejects(createTerrainPrimaryCostFixture({ ...options, cells: 256, spacing: 64 }), /halfExtent/);
});
