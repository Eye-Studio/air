import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
for (const name of ['wgsl-module-selector', 'ray-scene'])
  vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), scope);
const source = scope.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL();
const fn = scope.window.EngineWgslModuleSelector.functionRange(source, 'intersectBox').text;
const vector = (...v) => { if (v.length === 1) v = [v[0], v[0], v[0]]; return { x: v[0], y: v[1], z: v[2] }; };
const values = v => [v.x, v.y, v.z];
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => vector(...values(a).map((v, i) => v - values(b)[i]));
const scale = (a, s) => vector(...values(a).map(v => v * s));
const add = (...a) => vector(...[0, 1, 2].map(i => a.reduce((s, v) => s + values(v)[i], 0)));
const normalize = v => scale(v, 1 / Math.hypot(...values(v)));
const select = (a, b, c) => c ? b : a;
const packet = (xyz, w) => ({ xyz: vector(...xyz), w });
function box(center = [0, 0, 0], axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half = [1, 1, 1]) {
  return { centerHalfX: packet(center, half[0]), axisXHalfY: packet(axes[0], half[1]),
    axisYHalfZ: packet(axes[1], half[2]), axisZReflectivity: packet(axes[2], .4), colorRoughness: packet([.2, .3, .4], .25) };
}

// Execute the extracted canonical control/scalar body, lowering only vector
// arithmetic to JS helpers. This checks source behavior, not GPU f32 rounding.
function compile(text) {
  let body = text.slice(text.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let');
  assert.equal(body.split('ro - c').length, 2);
  body = body.replace('ro - c', 'sub(ro, c)');
  const normal = /ax \* (nLocal|selectedNormal)\.x \+ ay \* \1\.y \+ az \* \1\.z/;
  assert.match(body, normal);
  body = body.replace(normal, (_, n) => `add(scale(ax, ${n}.x), scale(ay, ${n}.y), scale(az, ${n}.z))`);
  const execute = new Function('ro', 'rd', 'b', 'vec3f', 'vec2f', 'dot', 'normalize', 'select', 'min', 'max', 'abs',
    'sub', 'scale', 'add', 'makeHit', body);
  return (ro, rd, b) => execute(vector(...ro), vector(...rd), b, vector, v => [v, v], dot, normalize, select,
    Math.min, Math.max, Math.abs, sub, scale, add, () => ({ t: -1, normal: vector(0) }));
}
const intersect = compile(fn);
const exitUpdate = `      if (t2 < tMax) {
        exitNormal = select(select(vec3f(0.0, 0.0, -signN), vec3f(0.0, -signN, 0.0), axis == 1), vec3f(-signN, 0.0, 0.0), axis == 0);
      }
`;
const oldFn = fn.replace('  var exitNormal = vec3f(0.0);\n', '').replace(exitUpdate, '')
  .replace('  let selectedNormal = select(exitNormal, nLocal, tMin > 0.001);\n', '').replaceAll('selectedNormal', 'nLocal');
const oldIntersect = compile(oldFn);
const near = (a, b, e = 1e-10) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const checkNormal = (hit, n) => values(hit.normal).forEach((v, i) => near(v, n[i]));

// Independent face-plane intersections for orthonormal boxes: retain ordered
// face ties and choose entry only above the canonical .001 threshold.
function oracle(ro, rd, b) {
  const axes = [b.axisXHalfY, b.axisYHalfZ, b.axisZReflectivity].map(p => normalize(p.xyz));
  const halves = [b.centerHalfX.w, b.axisXHalfY.w, b.axisYHalfZ.w], faces = [];
  const relative = sub(vector(...ro), b.centerHalfX.xyz), direction = vector(...rd);
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const denom = dot(direction, axes[axis]); if (Math.abs(denom) < 1e-5) continue;
    const t = (side * halves[axis] - dot(relative, axes[axis])) / denom;
    const p = add(relative, scale(direction, t));
    if (axes.every((a, i) => Math.abs(dot(p, a)) <= halves[i] + 1e-10))
      faces.push({ t, normal: values(scale(axes[axis], side)), entering: side * denom < 0, axis });
  }
  const entries = faces.filter(f => f.entering).sort((a, b) => b.t - a.t || a.axis - b.axis);
  const exits = faces.filter(f => !f.entering).sort((a, b) => a.t - b.t || a.axis - b.axis);
  const chosen = entries[0]?.t > .001 ? entries[0] : exits[0];
  return chosen?.t > .001 ? chosen : { t: -1 };
}

test('inside exits choose each actual face normal, including an exit axis different from the entry axis', () => {
  const b = box();
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const rd = [0, 0, 0]; rd[axis] = sign;
    const hit = intersect([0, 0, 0], rd, b); near(hit.t, 1); checkNormal(hit, rd);
  }
  const hit = intersect([.9, 0, 0], [.2, 1, 0], b);
  near(hit.t, .5); checkNormal(hit, [1, 0, 0]);
  assert.notDeepEqual(values(oldIntersect([.9, 0, 0], [.2, 1, 0], b).normal), values(hit.normal));
});

test('near-entry, boundary and .001 thresholds preserve t selection and now select the matching exit face', () => {
  const b = box();
  for (const x of [-1.0005, -1, -.9995]) {
    const hit = intersect([x, 0, 0], [1, 0, 0], b);
    near(hit.t, 1 - x); checkNormal(hit, [1, 0, 0]);
    assert.equal(hit.t, oldIntersect([x, 0, 0], [1, 0, 0], b).t);
  }
  assert.equal(intersect([1, 0, 0], [1, 0, 0], b).t, -1);
  assert.equal(intersect([0, 0, 0], [1000, 0, 0], b).t, -1);
  checkNormal(intersect([-1.002, 0, 0], [1, 0, 0], b), [-1, 0, 0]);
});

test('outside entries remain byte-for-value identical and entry/exit edge ties select the first axis', () => {
  const b = box();
  for (const [ro, rd] of [[[-3, 0, 0], [1, 0, 0]], [[3, .3, 0], [-1, .1, 0]],
    [[-3, -3, -3], [1, 1, 1]], [[0, 4, 0], [0, -1, 0]], [[2, 2, 0], [0, 1, 0]]])
    assert.deepEqual(intersect(ro, rd, b), oldIntersect(ro, rd, b));
  checkNormal(intersect([-3, -3, -3], [1, 1, 1], b), [-1, 0, 0]);
  checkNormal(intersect([0, 0, 0], [1, 1, 1], b), [1, 0, 0]);
  assert.equal(fn.split(exitUpdate).length, 2);
  assert.match(fn, /if \(t1 > tMin\)/); assert.match(fn, /if \(t2 < tMax\)/);
  assert.match(fn, /let t = select\(tMax, tMin, tMin > 0\.001\)/);
});

test('rotated/translated randomized boxes agree with independent face geometry and preserve material fields', () => {
  let state = 7171;
  const random = () => ((state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 2 ** 32);
  for (let i = 0; i < 300; i++) {
    const angle = random() * 6.28, axes = [[Math.cos(angle), Math.sin(angle), 0], [-Math.sin(angle), Math.cos(angle), 0], [0, 0, 1]];
    const center = [random() * 8, random() * 8, random() * 8], b = box(center, axes, [.5, 1.2, .8]);
    const local = i % 2 ? [2, random() - .5, random() - .5] : [random() - .5, random() - .5, random() - .5];
    const ro = values(add(vector(...center), ...axes.map((a, j) => scale(vector(...a), local[j]))));
    const rd = values(normalize(vector(random() - .5, random() - .5, random() - .5)));
    const actual = intersect(ro, rd, b), expected = oracle(ro, rd, b);
    near(actual.t, expected.t);
    if (expected.t > 0) { checkNormal(actual, expected.normal); assert.equal(actual.reflectivity, .4); assert.equal(actual.roughness, .25); }
    assert.equal(actual.t, oldIntersect(ro, rd, b).t);
  }
});
