import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isOutsideLightReceiverHeightHull as outside } from '../engine/render/optical-shadow-height-hull.mjs';
import { planOpticalReactiveSupport } from '../engine/render/optical-reactive-plan.mjs';
import { snapshotOpticalSceneSupport } from '../engine/render/optical-scene-support.mjs';
import { createCharacterPreviousGeometry } from '../engine/character/previous-geometry.mjs';

const root = {};
vm.runInNewContext(readFileSync(new URL('../engine/scene-lab-room.js', import.meta.url), 'utf8'), { window: root });
const lab = root.EngineSceneLabRoom.createLabRoomScene({ maxSpheres: 32, playerIndex: 0, sceneSeed: 42 });
const actor = { min: [-.4, 0, -20.4], max: [.4, 1.8, -19.6] };
const xyz = v => ['x', 'y', 'z'].map(k => Math.fround(v[k]));
const boxes = Array.from(lab.sceneObjects.filter(o => o.type === 'box'), b => ({
  name: b.name, center: xyz(b.center), half: xyz(b.half), axes: [xyz(b.axisX), xyz(b.axisY), xyz(b.axisZ)] }));
const lights = Array.from(lab.sceneObjects.filter(o => o.type === 'lineLight'), l => {
  const a = xyz(l.p0), b = xyz(l.p1), radius = Math.fround(l.radius);
  return { name: l.name, min: a.map((v, c) => Math.min(v, b[c]) - radius), max: a.map((v, c) => Math.max(v, b[c]) + radius) };
});
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const faces = boxes.flatMap(b => b.axes.flatMap((normal, axis) => [-1, 1].map(sign => ({
  box: b, axis, sign, normal, constant: -dot(normal, b.center) - sign * b.half[axis] }))));
const corners = b => Array.from({ length: 8 }, (_, bits) => b.min.map((v, c) => bits & (1 << c) ? b.max[c] : v));
// Independent corner enumeration, not the helper's endpoint/error arithmetic.
function interval(b, p) {
  const heights = corners(b).map(q => dot(p.normal, q) + p.constant);
  return [Math.min(...heights), Math.max(...heights)];
}
const pairs = faces.flatMap(face => lights.map(light => {
  const c = interval(actor, face), l = interval(light, face);
  return { face, light, c, l, crosses: l[0] <= 0 && l[1] >= 0,
    separated: c[1] < Math.min(0, l[0]) || c[0] > Math.max(0, l[1]), skipped: outside(actor, light, face) };
}));

test('enumerates every authored packed box-face/emitter pair and audits all positive skips', t => {
  assert.equal(boxes.length, 8); assert.equal(lights.length, 2);
  assert.equal(faces.length, 48); assert.equal(pairs.length, 96);
  assert.equal(new Set(pairs.map(p => `${p.face.box.name}/${p.face.axis}/${p.face.sign}/${p.light.name}`)).size, 96);
  const counts = { skipped: 0, crossingUnresolved: 0, heightOverlapUnresolved: 0, regular: 0 };
  for (const p of pairs) {
    if (p.skipped) { assert.equal(p.separated, true); counts.skipped++; }
    else if (p.crosses) counts.crossingUnresolved++;
    else {
      const sign = p.l[0] > 0 ? 1 : -1;
      const c = p.c.map(v => sign * v).sort((a, b) => a - b), l = p.l.map(v => sign * v).sort((a, b) => a - b);
      if (c[1] >= l[0]) counts.heightOverlapUnresolved++; else counts.regular++;
    }
  }
  assert.ok(counts.skipped > 0); assert.ok(counts.crossingUnresolved > 0);
  t.diagnostic(JSON.stringify(counts));
});

test('all four lamp-underside/emitter pairs cross the plane yet safely skip for a low actor', () => {
  const underside = pairs.filter(p => p.face.box.name.endsWith('.body') && p.face.axis === 1 && p.face.sign === -1);
  assert.equal(underside.length, 4);
  for (const p of underside) {
    assert.ok(Math.abs(-p.face.constant - 12.2) < 1e-5);
    assert.ok(Math.abs(p.light.min[1] - 12.165) < 1e-5 && Math.abs(p.light.max[1] - 12.215) < 1e-5);
    assert.equal(p.crosses, true); assert.equal(p.skipped, true);
    assert.ok(p.c[1] < Math.min(0, p.l[0]) - 10, 'independent height separation has a large margin');
  }
});

test('eight lamp end-plane crossings remain genuinely unresolved for the infinite-plane contract', () => {
  const ends = pairs.filter(p => p.face.box.name.endsWith('.body') && p.face.axis === 0);
  assert.equal(ends.length, 8);
  for (const p of ends) {
    assert.equal(p.crosses, true); assert.equal(p.skipped, false); assert.equal(p.separated, false);
    assert.equal(p.face.box.half[0], 12);
    assert.ok(Math.abs(p.light.min[0] + 12.025) < 1e-6 && Math.abs(p.light.max[0] - 12.025) < 1e-6);
    // Exhibit a light->INFINITE-plane segment passing through the caster.
    // This is not a claim that the finite lamp end face receives this shadow.
    const q = actor.min.map((v, c) => (v + actor.max[c]) / 2);
    const l = [p.face.sign > 0 ? p.light.min[0] : p.light.max[0], (p.light.min[1] + p.light.max[1]) / 2,
      (p.light.min[2] + p.light.max[2]) / 2];
    const hl = dot(p.face.normal, l) + p.face.constant, hq = dot(p.face.normal, q) + p.face.constant;
    const time = hl / (hl - hq); assert.ok(time > 1);
    const receiver = l.map((v, c) => v + time * (q[c] - v));
    assert.ok(Math.abs(dot(p.face.normal, receiver) + p.face.constant) < 1e-12);
    const fraction = 1 / time;
    const reconstructed = l.map((v, c) => v * (1 - fraction) + receiver[c] * fraction);
    reconstructed.forEach((v, c) => assert.ok(Math.abs(v - q[c]) < 1e-12));
    assert.ok(Math.abs(receiver[1] - p.face.box.center[1]) > p.face.box.half[1], 'witness lies outside finite fixture face');
  }
});

test('authored plane inventory still reports crossing fallback; underside fix is not whole-Lab admission', () => {
  const unique = new Map(faces.map(p => [[...p.normal, p.constant].join(','), { normal: p.normal, constant: p.constant }]));
  assert.ok(unique.size <= 32);
  const result = planOpticalReactiveSupport({ camera: { position: [0, 1.6, -22], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0],
    width: 256, height: 128, fov: 60, apertureDiameter: .03, focusDistance: 4, ySign: -1 },
    previousCamera: { position: [0, 1.6, -22], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
    sceneClearanceLowerBound: 1.6, dynamicBounds: [{ current: actor, previous: actor }], lights,
    receiverPlanes: [...unique.values()], planesComplete: true, historyAvailable: true, maxDilationRadius: 16383,
    features: { reflections: false, indirect: false, transmission: false, participatingMedia: false } });
  assert.ok(result.reasons.includes('light-crosses-receiver'));
  assert.ok(!result.reasons.includes('incomplete-receiver-planes'));
  assert.equal(result.global, true);
});

test('actual finite Lab support stays local while covering current and previous actor shadows', t => {
  const positions = Float32Array.from(corners(actor).flat());
  const previousGeometry = createCharacterPreviousGeometry({ vertexCount: 8, indices: new Uint32Array([0, 1, 2]) });
  previousGeometry.update({ positions, poseGeneration: 0 });
  const scene = { sphereCount: 0, centers: new Float32Array(0), prevCenters: new Float32Array(0),
    radii: new Float32Array(0), emissions: new Float32Array(0), boxCount: boxes.length,
    boxCenters: Float32Array.from(boxes.flatMap(b => b.center)), boxAxes: Float32Array.from(boxes.flatMap(b => b.axes.flat())),
    boxHalves: Float32Array.from(boxes.flatMap(b => b.half)), lineLightCount: lights.length,
    lineLightP0: Float32Array.from(lab.sceneObjects.filter(o => o.type === 'lineLight').flatMap(o => xyz(o.p0))),
    lineLightP1: Float32Array.from(lab.sceneObjects.filter(o => o.type === 'lineLight').flatMap(o => xyz(o.p1))),
    lineLightMeta: Float32Array.from(lab.sceneObjects.filter(o => o.type === 'lineLight').flatMap(o => [o.radius, o.emission])) };
  const camera = { position: [0, 1.6, -22], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0],
    width: 512, height: 320, fov: 60, apertureDiameter: .3, focusDistance: 4, ySign: -1 };
  const support = snapshotOpticalSceneSupport({ scene,
    pose: { currentPositions: positions, currentModelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), previousGeometry },
    cameraPosition: camera.position, headlamp: { position: [0, 1.6, -22], radius: .05, intensity: 0 } });
  const previous = { min: actor.min.map((v, c) => v - (c === 0 ? .1 : 0)), max: actor.max.map((v, c) => v - (c === 0 ? .1 : 0)) };
  const result = planOpticalReactiveSupport({ camera, previousCamera: camera, sceneClearanceLowerBound: support.clearance,
    dynamicBounds: [{ current: actor, previous }], lights: support.lights, receiverPlanes: support.receiverPlanes,
    planesComplete: support.planesComplete, historyAvailable: true, maxDilationRadius: 16383,
    features: { reflections: true, indirect: false, transmission: false, participatingMedia: false } });
  assert.equal(result.global, false, JSON.stringify(result.reasons));
  const affectedTiles = result.tileBytes.reduce((sum, v) => sum + v, 0);
  assert.ok(affectedTiles > 0 && affectedTiles < result.tileBytes.length, 'not FULL disguised as an all-ones local mask');
  let state = 713, witnesses = 0;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  function covered(receiver) {
    const p = receiver.map((v, c) => v - camera.position[c]);
    const angle = random() * 2 * Math.PI, radius = Math.sqrt(random()) * camera.apertureDiameter / 2;
    const lens = [Math.cos(angle) * radius, Math.sin(angle) * radius, 0], d = p.map((v, c) => v - lens[c]);
    const a = dot(d, d), b = dot(d, lens), cc = dot(lens, lens) - camera.focusDistance ** 2;
    const time = (-b + Math.sqrt(b * b - a * cc)) / a;
    const q = lens.map((v, c) => v + time * d[c]);
    if (q[2] <= 0) return true;
    const focal = camera.height / Math.tan(camera.fov * Math.PI / 360);
    const x = camera.width / 2 + focal * q[0] / q[2], y = camera.height / 2 - focal * q[1] / q[2];
    return x < 0 || y < 0 || x >= camera.width || y >= camera.height
      || result.rects.some(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1);
  }
  for (const face of faces) for (const light of lights) for (const caster of [actor, previous]) for (let sample = 0; sample < 40; sample++) {
    const p = caster.min.map((v, c) => v + random() * (caster.max[c] - v));
    const l = light.min.map((v, c) => v + random() * (light.max[c] - v));
    const hl = dot(face.normal, l) + face.constant, hp = dot(face.normal, p) + face.constant;
    const time = hl / (hl - hp);
    if (!Number.isFinite(time) || time < 1) continue;
    const receiver = l.map((v, c) => v + time * (p[c] - v));
    const delta = receiver.map((v, c) => v - face.box.center[c]);
    if (face.box.axes.some((axis, c) => Math.abs(dot(axis, delta)) > face.box.half[c] + 1e-9)) continue;
    assert.ok(covered(receiver)); witnesses++;
  }
  assert.ok(witnesses > 20);
  t.diagnostic(JSON.stringify({ affectedTiles, totalTiles: result.tileBytes.length, witnesses }));
});
