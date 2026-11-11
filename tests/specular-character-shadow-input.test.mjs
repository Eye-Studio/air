import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createSpecularCharacterShadowInputs as create, applyCharacterShadowState as apply }
  from '../tools/helpers/specular-character-shadow-input.mjs';

const h = await loadRayTransport('specular');
const manifest = h.manifest.buildSpecularTransportWGSL(h.ray,
  { primaryWater: false, worldGeometry: false, maxSpheres: 32 }).manifest;
const copy = x => JSON.parse(JSON.stringify(x));
const f = Math.fround;
const field = (inputs, path, pixel = 0, length = 1) => Array.from(inputs.records.slice(
  pixel * 96 + inputs.metadata.offsets[path] / 4, pixel * 96 + inputs.metadata.offsets[path] / 4 + length));

test('actual manifest-derived offsets pack active shaded compact leaves, with zero dead fields', () => {
  const before = JSON.stringify(manifest), inputs = create({ manifest });
  assert.equal(JSON.stringify(manifest), before);
  assert.equal(inputs.records.byteLength, 16 * 16 * 384);
  assert.equal(inputs.uniforms.length, 124);
  assert.equal(inputs.lineLights.length, 96);
  assert.equal(inputs.metadata.offsets['base.applyReflection'], 16);
  assert.equal(inputs.metadata.offsets['leaf.ro'], 208);
  assert.equal(inputs.metadata.offsets['leaf.hit.t'], 240);
  assert.equal(inputs.metadata.offsets['leaf.hit.normal'], 256);
  assert.equal(inputs.metadata.offsets['leaf.hit.color'], 272);
  const active = ['isSpecular', 'base.applyReflection', 'base.reflectionFade', 'base.mixFactor',
    'base.useShaded', 'leaf.useShaded', 'leaf.weight', 'leaf.hit.t'];
  for (const path of active) assert.deepEqual(field(inputs, path), [1], path);
  assert.deepEqual(field(inputs, 'leaf.hit.color', 0, 3), [.6, .65, .7].map(f));
  assert.deepEqual(field(inputs, 'leaf.hit.normal', 0, 3), [0, 1, 0]);
  assert.deepEqual(field(inputs, 'leaf.rd', 0, 3), [0, -1, 0]);
  const written = new Set(active.map(path => inputs.metadata.offsets[path] / 4));
  for (const path of ['leaf.ro', 'leaf.rd', 'leaf.hit.normal', 'leaf.hit.color'])
    for (let i = 0; i < 3; i++) written.add(inputs.metadata.offsets[path] / 4 + i);
  for (let i = 0; i < 96; i++) if (!written.has(i)) assert.equal(inputs.records[i], 0, `dead word ${i}`);
});

test('receiver grid follows arbitrary bounds and uses centered pixel footprints', () => {
  const bounds = { lo: [2, -3, 4], hi: [4, 1, 8] };
  const inputs = create({ manifest, width: 4, height: 2, bounds });
  assert.deepEqual(inputs.metadata.center, [3, -1, 6]);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) {
    const ro = field(inputs, 'leaf.ro', y * 4 + x, 3);
    assert.deepEqual(ro, [3 + ((x + .5) / 4 * 2 - 1) * 1.2, -2.06,
      6 + ((y + .5) / 2 * 2 - 1) * 1.2].map(f));
    assert.ok(Math.abs(ro[1] - 1 - inputs.metadata.receiverY) < 1e-6);
  }
  const single = create({ manifest, width: 1, height: 1, bounds });
  assert.deepEqual(field(single, 'leaf.ro', 0, 3), [3, f(-2.06), 6]);
  bounds.lo[0] = 900;
  assert.equal(inputs.metadata.bounds.lo[0], 2);
});

test('uniform slots and eight finite tangent emitters match shader ABI', () => {
  const inputs = create({ manifest }), u = inputs.uniforms, { center, bounds } = inputs.metadata;
  assert.deepEqual(Array.from(u.slice(0, 2)), [16, 16]);
  for (const i of [13, 18]) assert.equal(u[i], 1);
  assert.equal(u[20], 0); assert.equal(u[22], 0); assert.equal(u[23], 0);
  assert.deepEqual(Array.from(u.slice(32, 39)), [...center.slice(0, 1), bounds.hi[1] + 1.5, center[2], 25, 1, 1, 1].map(f));
  assert.deepEqual(Array.from(u.slice(40, 44)), [0, 1, 0, 0]);
  assert.deepEqual(Array.from(u.slice(90, 96)), [8, f(.12), 0, -1, 0, -.5]);
  assert.equal(u[27], 0); assert.equal(u[31], 0); assert.equal(u[89], 0);
  for (let i = 0; i < 8; i++) {
    const light = inputs.lineLights.slice(i * 12, (i + 1) * 12);
    assert.equal(light[3], f(.12)); assert.equal(light[7], 10);
    assert.deepEqual(Array.from(light.slice(8)), [.7, .8, 1, 0].map(f));
    const mid = [(light[0] + light[4]) / 2 - center[0], (light[2] + light[6]) / 2 - center[2]];
    const tangent = [light[4] - light[0], light[6] - light[2]];
    assert.ok(Math.abs(Math.hypot(...tangent) - 1.6) < 1e-6);
    assert.ok(Math.abs(mid[0] * tangent[0] + mid[1] * tangent[1]) < 1e-6);
    assert.ok(light[1] >= bounds.hi[1] + 1 - 1e-6 && light[1] <= bounds.hi[1] + 2 + 1e-6);
  }
  for (const array of [inputs.records, u, inputs.lineLights]) assert.ok(array.every(Number.isFinite));
});

test('fresh arrays and state snapshots preserve f32 shader thresholds and full-BVH tags', () => {
  const a = create({ manifest }), b = create({ manifest });
  const before = a.uniforms.slice();
  for (const mode of [0, 1, 2, 2.5, 2.75, 3, 2.50000001]) {
    const state = apply(a, { mode, lineCount: 4, headlampIntensity: 12,
      posePacket: { nodeCount: 123, triangleOffset: 456 } });
    assert.equal(state[14], f(mode)); assert.equal(state[90], 4); assert.equal(state[35], 12);
    assert.equal(state[98], -123); assert.equal(state[99], 456);
    assert.notEqual(state.buffer, a.uniforms.buffer);
    const off = apply({ uniforms: state }, { character: false });
    for (const i of [87, 88, 98, 99]) assert.equal(off[i], 0);
    assert.equal(state[98], -123);
  }
  assert.deepEqual(a.uniforms, before);
  for (const key of ['records', 'uniforms', 'lineLights']) {
    assert.notEqual(a[key].buffer, b[key].buffer);
    a[key][0] = 999;
    assert.notEqual(b[key][0], 999);
  }
});

test('malformed bounds, sizes, unknown options and manifest ABI drift are rejected', () => {
  for (const bounds of [null, {}, { lo: [0, 0, 0], hi: [0, 1, 1] },
    { lo: [0, 2, 0], hi: [1, 1, 1] }, { lo: [NaN, 0, 0], hi: [1, 1, 1] },
    { lo: [0, 0], hi: [1, 1, 1] }, { lo: [0, 0, 0], hi: [Infinity, 1, 1] }])
    assert.throws(() => create({ manifest, bounds }), TypeError);
  for (const value of [0, -1, 1.5, NaN, Infinity, '16', 129, 1000000])
    for (const key of ['width', 'height']) assert.throws(() => create({ manifest, [key]: value }), TypeError);
  assert.throws(() => create({ manifest, typo: true }), /Unknown/);
  for (const mutate of [m => { m.bytesPerPixel = 448; }, m => { delete m.layouts.Hit; },
    m => { m.layouts.SpecularCompactPixel.stride = 400; },
    m => { m.layouts.SpecularContinuationLeaf.members[0].type = 'vec4f'; },
    m => { m.layouts.Hit.members[1].offset += 4; },
    m => { m.layouts.SpecularStageBase.members[0].size = 8; }]) {
    const bad = copy(manifest); mutate(bad);
    assert.throws(() => create({ manifest: bad }), TypeError);
  }
});

test('state options reject invalid values without touching inputs', () => {
  const inputs = create({ manifest }), before = inputs.uniforms.slice();
  for (const args of [{ mode: NaN }, { mode: Infinity }, { mode: -1 }, { lineCount: 9 },
    { lineCount: 1.5 }, { headlampIntensity: -1 }, { character: 1 }, { unknown: 0 },
    { posePacket: {} }, { posePacket: { nodeCount: 0, triangleOffset: 4 } },
    { posePacket: { nodeCount: 2, triangleOffset: 1.5 } }])
    assert.throws(() => apply(inputs, args), TypeError);
  assert.deepEqual(inputs.uniforms, before);
  assert.throws(() => apply({ uniforms: new Float32Array(128) }), TypeError);
});
