import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildAtmosphereWorkloadReplay } from '../tools/candidates/atmosphere-workload-replay.mjs';
import { buildAtmosphereWorkloadCounters, ATMOSPHERE_COUNTER_NAMES } from '../tools/candidates/atmosphere-workload-counters.mjs';
import { encodeAtmosphereWorkload, decodeAtmosphereWorkload } from '../tools/candidates/atmosphere-workload.mjs';

const { manifest: factory, ray, builder } = await loadRayTransport('specular');
const graph = factory.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false });
function controlledPacket() {
  const offset = (type, name) => graph.manifest.layouts[type].members.find(m => m.name === name).offset;
  const scratch = new Uint8Array(384 * 3), view = new DataView(scratch.buffer);
  const uniforms = new Uint8Array(496);
  new DataView(uniforms.buffer).setFloat32(11 * 16 + 8, 1, true);
  const leaf = offset('SpecularCompactPixel', 'leaf'), hit = leaf + offset('SpecularContinuationLeaf', 'hit');
  for (let i = 0; i < 3; i++) {
    const base = i * 384;
    view.setFloat32(base + offset('SpecularCompactPixel', 'isSpecular'), 1, true);
    view.setFloat32(base + offset('SpecularCompactPixel', 'base') + offset('SpecularStageBase', 'applyReflection'), 1, true);
    view.setFloat32(base + hit + offset('Hit', 't'), i === 0 ? -1 : 2, true);
    view.setFloat32(base + leaf + offset('SpecularContinuationLeaf', 'rd') + 4, -0, true);
    view.setFloat32(base + leaf + offset('SpecularContinuationLeaf', 'rd') + 8, 1, true);
  }
  return { capturePoint: 'after-specularLighting', resourceScope: 'atmosphere-body',
    metadata: { capturePoint: 'after-specularLighting', captureSchema: 2, resourceScope: 'atmosphere-body', terrainVersion: 7,
      manifest: structuredClone(graph.manifest), scope: 'CONTROLLED disabled terrain, not an actual GPU capture' },
    sections: { scratch, tile: new Uint8Array(new Uint32Array([19, 23, 3, 1]).buffer), uniforms,
      relief: new Uint8Array(64), terrain: new Uint8Array(128),
      prepare: new TextEncoder().encode(graph.files['specular-prepare.wgsl']),
      expand: new TextEncoder().encode(graph.files['specular-expand.wgsl']),
      lighting: new TextEncoder().encode(graph.files['specular-lighting.wgsl']),
      solar: new TextEncoder().encode(graph.files['specular-solar-lighting.wgsl']) } };
}

test('complete atmosphere replay preserves source, terrain capacity, raw directions and pixel identity', async () => {
  const packet = controlledPacket(), before = new TextDecoder().decode(packet.sections.solar);
  const pending = buildAtmosphereWorkloadReplay(packet);
  packet.sections.terrain.fill(99); packet.sections.scratch.fill(255);
  packet.metadata.manifest.recordType = 'changed';
  const result = await pending;
  assert.equal(result.count, 1); assert.deepEqual([...result.pixels], [19, 23]);
  assert.equal(result.terrain.length, 128); assert.ok(result.terrain.every(v => v === 0));
  assert.deepEqual([...new Uint32Array(result.directions.buffer)], [0, 0x80000000, 0x3f800000, 0]);
  assert.equal(result.terrainVersion, 7);
  assert.match(result.code, /uCamPos\(\)\+up\*SURFACE_RAY_BIAS/);
  assert.match(result.code, /integrateAtmosphereSegment\(rd,bodyHit,false\)/);
  assert.equal(builder.functionRange(result.code, 'integrateAtmosphereSegment').text,
    builder.functionRange(before, 'integrateAtmosphereSegment').text);
  assert.match(result.code, /fn intersectTerrainPatch\(/);
  assert.doesNotMatch(result.code, /fn shadeSolarInternal\(/);
  assert.match(result.scope, /Excludes remaining Solar/);
  assert.deepEqual(result.completion, { strideWords: 8, offsetWords: 7, value: 1150959616 });
});

test('old or missing-resource packets never silently acquire disabled terrain', async () => {
  const old = controlledPacket(); delete old.resourceScope;
  await assert.rejects(buildAtmosphereWorkloadReplay(old), /Own atmosphere|resources/);
  const missing = controlledPacket(); delete missing.sections.terrain;
  await assert.rejects(buildAtmosphereWorkloadReplay(missing), /Atmosphere workload object shape/);
  for (const change of [p => { p.metadata.captureSchema = 1; }, p => { p.metadata.terrainVersion = -1; },
    p => { p.metadata.resourceScope = 'full-solar'; }]) {
    const p = controlledPacket(); change(p); await assert.rejects(buildAtmosphereWorkloadReplay(p), /generation mismatch/);
  }
});

test('disabled atmosphere, metadata accessors and shared terrain reject before replay', async () => {
  for (const flag of [0, NaN, Infinity]) {
    const p = controlledPacket();
    new DataView(p.sections.uniforms.buffer).setFloat32(11 * 16 + 8, flag, true);
    await assert.rejects(buildAtmosphereWorkloadReplay(p), /disabled Solar sky caller/);
  }
  let calls = 0;
  const accessor = controlledPacket();
  Object.defineProperty(accessor.metadata, 'terrainVersion', { get() { calls++; return 7; }, enumerable: true });
  await assert.rejects(buildAtmosphereWorkloadReplay(accessor), /Own data property/);
  assert.equal(calls, 0);
  const shared = controlledPacket(); shared.sections.terrain = new Uint8Array(new SharedArrayBuffer(128));
  await assert.rejects(buildAtmosphereWorkloadReplay(shared), /Shared workload/);
});

test('caller/integrator drift, logging collisions and absent sky callers reject', async () => {
  for (const [from, to] of [['let stepLen = path / 12.0;', 'let stepLen = path / 8.0;'],
    ['if (blocked > 0.0)', 'if (blocked > 1.0)']]) {
    const p = controlledPacket(), source = new TextDecoder().decode(p.sections.solar);
    assert.ok(source.includes(from)); p.sections.solar = new TextEncoder().encode(source.replace(from, to));
    await assert.rejects(buildAtmosphereWorkloadReplay(p), /policy drift/);
  }
  const none = controlledPacket(); none.sections.scratch.fill(0);
  await assert.rejects(buildAtmosphereWorkloadReplay(none), /No actual Solar sky/);
  const collision = controlledPacket();
  collision.sections.solar = new TextEncoder().encode(new TextDecoder().decode(collision.sections.solar) + '\n// atmosphereWorkloadReplay');
  await assert.rejects(buildAtmosphereWorkloadReplay(collision), /collision/);
});

test('AIRATM01 decoder feeds the replay without changing the supplied resource bytes', async () => {
  const controlled = controlledPacket();
  const bytes = await encodeAtmosphereWorkload({ metadata: controlled.metadata, sections: controlled.sections });
  const decoded = await decodeAtmosphereWorkload(bytes), result = await buildAtmosphereWorkloadReplay(decoded);
  assert.deepEqual(result.terrain, controlled.sections.terrain);
  assert.equal(result.count, 1);
});

test('complete canonical atmosphere closure validates in actual Naga', { skip: !process.env.AIR_WGSL_VALIDATOR }, async () => {
  const result = await buildAtmosphereWorkloadReplay(controlledPacket());
  const checked = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: result.code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(checked.error); assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('work counters preserve original helper arithmetic and separate camera/integral phases', async () => {
  const replay = await buildAtmosphereWorkloadReplay(controlledPacket()), before = replay.code;
  const input = { ...replay }, pending = buildAtmosphereWorkloadCounters(input);
  input.code = 'changed during selector load'; input.count = 999;
  const counted = await pending;
  assert.equal(replay.code, before); assert.equal(counted.outputBytes, replay.count * 96);
  assert.deepEqual(counted.counterNames, ATMOSPHERE_COUNTER_NAMES);
  assert.deepEqual(counted.completion, { strideWords: 24, offsetWords: 7, value: 1150959616 });
  for (const [index, name] of ['intersectGravityBodyDistanceHit', 'globalReliefTraceSample',
    'intersectTerrainPatchLocalAt', 'terrainIntersectTriangle', 'atmosphereDensity',
    'opticalDepthToSun', 'intersectGlobalReliefDistance', 'terrainHeightSampleAt'].entries()) {
    const text = builder.functionRange(counted.code, name).text;
    const insertion = `\n atmosphereDiagnosticCounts[atmosphereDiagnosticPhase*8u+${index}u]+=1u;`;
    assert.equal(text.split(insertion).length, 2);
    assert.equal(text.replace(insertion, ''), builder.functionRange(before, name).text);
  }
  assert.match(counted.code, /atmosphereDiagnosticPhase=1u;\n let atmosphere=integrateAtmosphereSegment/);
  assert.match(counted.scope, /Instrumented time is not GPU cost/);
  await assert.rejects(buildAtmosphereWorkloadCounters(counted), /Uninstrumented canonical/);
  await assert.rejects(buildAtmosphereWorkloadCounters({ ...replay, code: before.replace(' let rd=', ' var rd=') }), /entry drift/);
  if (process.env.AIR_WGSL_VALIDATOR) {
    const checked = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: counted.code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error); assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  }
});

test('complete-integral directional arm changes only the initial camera body query', async () => {
  const packet = controlledPacket();
  const original = await buildAtmosphereWorkloadReplay(packet);
  const changed = await buildAtmosphereWorkloadReplay(packet, 'sky-directional');
  assert.match(changed.code, /let bodyHit=solarSkyBody_intersectGravityBody\(/);
  for (const name of ['integrateAtmosphereSegment', 'opticalDepthToSun', 'atmosphereDensity',
    'globalReliefField', 'intersectGlobalReliefDistance', 'intersectGravityBody']) {
    assert.equal(builder.functionRange(changed.code, name).text, builder.functionRange(original.code, name).text);
  }
  assert.deepEqual(changed.terrain, original.terrain); assert.deepEqual(changed.directions, original.directions);
  await assert.rejects(buildAtmosphereWorkloadReplay(packet, 'unknown'), /Unsupported/);
  await assert.rejects(buildAtmosphereWorkloadCounters(changed), /Uninstrumented canonical/);
  if (process.env.AIR_WGSL_VALIDATOR) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: changed.code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
