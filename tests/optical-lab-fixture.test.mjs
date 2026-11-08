import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOpticalLabFixture as build } from '../tools/helpers/optical-lab-fixture.mjs';
import { buildLabScenePacket } from '../native/tools/export-lab-scene.mjs';

const bits = floats => new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
test('canonical authoring is unchanged, all geometry retained and binding capacities match ray ABI', () => {
  const result = build(), original = buildLabScenePacket({ sceneSeed: 42 });
  assert.deepEqual(result.authored, original);
  assert.deepEqual([...result.bindings.keys()], [1, 6, 12]);
  assert.equal(result.scene.sphereCount, original.geometry.spheres.length); assert.equal(result.scene.sphereCount, 31);
  assert.equal(result.scene.boxCount, 8); assert.equal(result.scene.lineLightCount, 2);
  assert.deepEqual([...result.bindings.values()].map(a => a.length), [32 * 16, 32 * 24, 8 * 12]);
  for (const a of result.bindings.values()) assert.ok(a instanceof Float32Array && a.every(Number.isFinite));
  assert.ok(original.geometry.spheres.some(s => s.center[1] === -1000), 'parked authored spheres are not silently dropped');
});

test('all active binding words independently match canonical sphere, box and lamp records', () => {
  const { authored: a, scene, bindings } = build();
  const expectedSpheres = new Float32Array(32 * 16), expectedBoxes = new Float32Array(32 * 24), expectedLines = new Float32Array(8 * 12);
  for (let i = 0; i < a.geometry.spheres.length; i++) {
    const s = a.geometry.spheres[i], at = i * 16;
    for (let c = 0; c < 3; c++) { expectedSpheres[at + c] = s.center[c]; expectedSpheres[at + 4 + c] = s.color[c]; expectedSpheres[at + 12 + c] = s.center[c]; }
    for (const [lane, v] of [[3, s.radius], [7, s.reflectivity], [8, s.roughness], [9, s.emission], [15, 1]]) expectedSpheres[at + lane] = v;
    assert.deepEqual([...scene.centers.subarray(i * 3, i * 3 + 3)], [...expectedSpheres.subarray(at, at + 3)]);
  }
  for (let i = 0; i < a.geometry.boxes.length; i++) {
    const b = a.geometry.boxes[i], at = i * 24;
    for (let c = 0; c < 3; c++) {
      expectedBoxes[at + c] = b.center[c]; expectedBoxes[at + 4 + c] = b.axis_x[c];
      expectedBoxes[at + 8 + c] = b.axis_y[c]; expectedBoxes[at + 12 + c] = b.axis_z[c]; expectedBoxes[at + 16 + c] = b.color[c];
    }
    for (const [lane, v] of [[3, b.half[0]], [7, b.half[1]], [11, b.half[2]], [15, b.reflectivity], [19, b.roughness], [20, b.material_type]]) expectedBoxes[at + lane] = v;
    assert.equal(scene.boxMaterials[i * 3], Math.fround(b.reflectivity));
  }
  for (let i = 0; i < a.line_lights.length; i++) {
    const l = a.line_lights[i], at = i * 12;
    for (let c = 0; c < 3; c++) { expectedLines[at + c] = l.p0[c]; expectedLines[at + 4 + c] = l.p1[c]; expectedLines[at + 8 + c] = l.color[c]; }
    expectedLines[at + 3] = l.radius; expectedLines[at + 7] = l.emission;
  }
  assert.deepEqual(bits(bindings.get(1)), bits(expectedSpheres));
  assert.deepEqual(bits(bindings.get(6)), bits(expectedBoxes)); assert.deepEqual(bits(bindings.get(12)), bits(expectedLines));
  assert.equal(a.geometry.boxes.filter(b => b.reflectivity < 0).length, 2);
  for (const [i, b] of a.geometry.boxes.entries()) if (b.reflectivity < 0) {
    assert.equal(bindings.get(6)[i * 24 + 15], Math.fround(b.reflectivity)); assert.ok(b.reflectivity < -200);
  }
});

test('origin rebasing is F64 subtraction BEFORE final F32, including prior sphere centers and endpoints', () => {
  const original = buildLabScenePacket({ sceneSeed: 42 });
  const origin = [original.geometry.spheres[0].center[0] - 2 ** -25, 1.73, -7.19], copy = origin.slice();
  const { authored, scene, bindings } = build({ origin }); assert.deepEqual(authored, original);
  for (let i = 0; i < scene.sphereCount; i++) for (let c = 0; c < 3; c++) {
    const v = Math.fround(authored.geometry.spheres[i].center[c] - copy[c]);
    assert.equal(scene.centers[i * 3 + c], v); assert.equal(scene.prevCenters[i * 3 + c], v);
    assert.equal(bindings.get(1)[i * 16 + c], v); assert.equal(bindings.get(1)[i * 16 + 12 + c], v);
  }
  assert.equal(scene.centers[0], 2 ** -25);
  assert.notEqual(scene.centers[0], Math.fround(Math.fround(original.geometry.spheres[0].center[0]) - copy[0]));
  for (let i = 0; i < scene.boxCount; i++) for (let c = 0; c < 3; c++) assert.equal(scene.boxCenters[i * 3 + c], Math.fround(authored.geometry.boxes[i].center[c] - copy[c]));
  for (let i = 0; i < scene.lineLightCount; i++) for (let c = 0; c < 3; c++) {
    assert.equal(scene.lineLightP0[i * 3 + c], Math.fround(authored.line_lights[i].p0[c] - copy[c]));
    assert.equal(scene.lineLightP1[i * 3 + c], Math.fround(authored.line_lights[i].p1[c] - copy[c]));
  }
  origin.fill(99); assert.equal(scene.centers[0], 2 ** -25);
});

test('fresh independent scene/binding arrays, seed determinism and strict malformed input rejection', () => {
  const a = build(), b = build(); assert.deepEqual(a.authored, b.authored);
  a.scene.centers.fill(99); a.bindings.get(12).fill(0); a.authored.geometry.boxes[0].center[0] = 99;
  assert.notEqual(b.scene.centers[0], 99); assert.ok(b.bindings.get(12)[7] > 0);
  assert.equal(b.authored.geometry.boxes[0].center[0], 0);
  assert.notDeepEqual(build({ sceneSeed: 43 }).authored.geometry.spheres, b.authored.geometry.spheres);
  for (const options of [null, false, [], { extra: 1 }, { origin: [0, , 0] }, { origin: [0, Infinity, 0] },
    { origin: new Float32Array(3) }, { sceneSeed: -1 }, { sceneSeed: null }, { sceneSeed: 2 ** 32 }, { origin: [Number.MAX_VALUE, 0, 0] }]) assert.throws(() => build(options));
});
