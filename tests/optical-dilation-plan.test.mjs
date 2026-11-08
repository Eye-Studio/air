import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { planOpticalDilation as schedule } from '../engine/render/optical-dilation-plan.mjs';
import { planOpticalReactiveSupport as support } from '../engine/render/optical-reactive-plan.mjs';

function apply(input, width, height, steps) {
  let data = input.slice();
  for (const [dx, dy] of steps) {
    const next = new Uint8Array(data.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (const sign of [-1, 0, 1])
      next[y * width + x] |= data[Math.max(0, Math.min(height - 1, y + sign * dy)) * width + Math.max(0, Math.min(width - 1, x + sign * dx))];
    data = next;
  }
  return data;
}
function brute(input, width, height, rx, ry) {
  const result = new Uint8Array(input.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    for (let j = Math.max(0, y - ry); j <= Math.min(height - 1, y + ry); j++)
      for (let i = Math.max(0, x - rx); i <= Math.min(width - 1, x + rx); i++) result[y * width + x] |= input[j * width + i];
  }
  return result;
}
let randomState = 0x9120ab;
function random() { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState / 2 ** 32; }
function fixture() {
  const camera = { position: [0, 0, 0], forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0],
    width: 960, height: 544, fov: 60, apertureDiameter: .3, focusDistance: 4, ySign: -1 };
  return { camera, previousCamera: structuredClone(camera), historyAvailable: true, sceneClearanceLowerBound: .5,
    dynamicBounds: [], lights: [], receiverPlanes: [], planesComplete: true,
    features: { reflections: false, indirect: false, transmission: false, participatingMedia: false } };
}

test('powers plus residual give exact radii, horizontal first, immutable fresh arrays and logarithmic bounds', () => {
  assert.deepEqual(schedule({ width: 1, height: 1, radiusX: 0, radiusY: 0 }), []);
  assert.deepEqual(schedule({ width: 6, height: 5, radiusX: 5, radiusY: 4 }), [[1, 0], [2, 0], [2, 0], [0, 1], [0, 2], [0, 1]]);
  for (const [width, height] of [[1, 16384], [16384, 1], [2048, 2048], [960, 544], [17, 11], [2, 2]]) {
    const p = { width, height, radiusX: width - 1, radiusY: height - 1 }, before = { ...p }, steps = schedule(p);
    assert.deepEqual(p, before); assert.equal(steps.reduce((s, v) => s + v[0], 0), p.radiusX);
    assert.equal(steps.reduce((s, v) => s + v[1], 0), p.radiusY);
    assert.ok(steps.length <= Math.ceil(Math.log2(width)) + Math.ceil(Math.log2(height)));
    assert.ok(Object.isFrozen(steps) && steps.every(Object.isFrozen));
    let vertical = false;
    for (const [dx, dy] of steps) {
      if (dy) vertical = true; if (vertical) assert.equal(dx, 0);
      assert.ok((dx > 0 && dy === 0) || (dy > 0 && dx === 0));
    }
    const other = schedule(p); assert.notEqual(other, steps); if (steps.length) assert.notEqual(other[0], steps[0]);
  }
});

test('integer Minkowski support has no holes or excessive extent for every radius through 1024', () => {
  for (let r = 0; r <= 1024; r++) {
    const steps = schedule({ width: 1025, height: 1, radiusX: r, radiusY: 0 });
    let reach = 0;
    for (const [d] of steps) { assert.ok(d <= 2 * reach + 1); reach += d; }
    assert.equal(reach, r);
  }
  for (const r of [0, 1, 2, 4, 5, 8, 13, 31, 64]) {
    let offsets = new Set([0]);
    for (const [d] of schedule({ width: 65, height: 1, radiusX: r, radiusY: 0 }))
      offsets = new Set([...offsets].flatMap(x => [x - d, x, x + d]));
    assert.deepEqual([...offsets].sort((a, b) => a - b), Array.from({ length: 2 * r + 1 }, (_, i) => i - r));
  }
});

test('independent brute-force rectangle OR equals three-tap schedule on random fields and all edge radii', () => {
  for (const [width, height] of [[1, 9], [9, 1], [2, 3], [7, 5], [13, 9]]) {
    for (let n = 0; n < 20; n++) {
      const rx = n < 2 ? n * (width - 1) : Math.floor(random() * width);
      const ry = n < 2 ? n * (height - 1) : Math.floor(random() * height);
      const input = Uint8Array.from({ length: width * height }, () => +(random() < .12));
      if (n % 3 === 0) { input.fill(0); input[n % input.length] = 1; }
      assert.deepEqual(apply(input, width, height, schedule({ width, height, radiusX: rx, radiusY: ry })), brute(input, width, height, rx, ry));
    }
  }
});

test('large radii beyond 384 preserve impulse support and screen-edge behavior exactly', () => {
  for (const [width, height] of [[1025, 1], [1, 1025]]) for (const r of [385, 511, 512, 600, 1024]) {
    const input = new Uint8Array(1025); input[0] = 1; input[512] = 1;
    const rx = width === 1 ? 0 : r, ry = height === 1 ? 0 : r;
    assert.deepEqual(apply(input, width, height, schedule({ width, height, radiusX: rx, radiusY: ry })), brute(input, width, height, rx, ry));
  }
});

test('strict extent/radius validation rejects sparse, malformed and oversized plans', () => {
  const good = { width: 8, height: 9, radiusX: 2, radiusY: 3 };
  for (const bad of [null, [], false, {}, { ...good, extra: 1 }, { ...good, [Symbol('extra')]: 1 }, Object.create(good)]) assert.throws(() => schedule(bad));
  for (const key of Object.keys(good)) for (const value of [undefined, null, true, '1', NaN, Infinity, -.5, 1.5, -1])
    assert.throws(() => schedule({ ...good, [key]: value }));
  assert.throws(() => schedule({ ...good, width: 0 })); assert.throws(() => schedule({ ...good, height: 16385 }));
  assert.throws(() => schedule({ width: 4096, height: 2048, radiusX: 0, radiusY: 0 }));
  assert.throws(() => schedule({ ...good, radiusX: 8 })); assert.throws(() => schedule({ ...good, radiusY: 9 }));
});

test('negotiated physical support removes only the capacity fallback, never clamps to 384 or bypasses cold history', () => {
  const input = fixture(), old = support(input), next = support({ ...input, maxDilationRadius: 16383 });
  assert.equal(old.global, true); assert.ok(old.reasons.includes('dilation-capacity')); assert.deepEqual(old.radii, [0, 0]);
  assert.equal(next.global, false); assert.ok(next.radii[0] > 384 && next.radii[1] > 384);
  assert.equal(next.reasons.includes('dilation-capacity'), false);
  const c = input.camera, r = c.apertureDiameter / 2, f = c.height / Math.tan(c.fov * Math.PI / 360);
  const cos = 1 / Math.sqrt(1 + Math.tan(c.fov * Math.PI / 360) ** 2 * ((c.width / (2 * c.height)) ** 2 + .25));
  const near = (input.sceneClearanceLowerBound - r) * c.focusDistance * cos / (c.focusDistance + r);
  const physical = Math.ceil(r * f * (1 / near + (c.focusDistance + r) / (c.focusDistance * cos * (c.focusDistance - r)))) + 2;
  assert.deepEqual(next.radii, [Math.min(c.width - 1, physical), Math.min(c.height - 1, physical)]);
  assert.deepEqual([...new Uint32Array(next.frameBytes.buffer)].slice(4, 6), next.radii);
  const steps = schedule({ width: c.width, height: c.height, radiusX: next.radii[0], radiusY: next.radii[1] });
  assert.equal(steps.reduce((s, v) => s + v[0], 0), next.radii[0]);
  const cold = support({ ...input, historyAvailable: false, maxDilationRadius: 16383 });
  assert.equal(cold.global, true); assert.ok(cold.reasons.includes('missing-submitted-guides')); assert.deepEqual(cold.radii, [0, 0]);
  for (const maxDilationRadius of [-1, 16384, .5, null, true, '384', Infinity, NaN])
    assert.throws(() => support({ ...input, maxDilationRadius }));
  const tiny = fixture(); tiny.camera.width = tiny.camera.height = 1;
  assert.deepEqual(support({ ...tiny, maxDilationRadius: 0 }).radii, [0, 0]);
});

test('default and explicit 384 preserve full outputs of the independently pinned pre-change planner', async () => {
  const root = new URL('../docs/evidence/optical-reactive-support-20261108/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root)));
  const pin = index.sources['engine/render/optical-reactive-plan.mjs'];
  const bytes = await readFile(new URL(pin.file, root));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
  const { planOpticalReactiveSupport: prior } = await import(`data:text/javascript;base64,${bytes.toString('base64')}`);
  for (const variant of ['wide', 'small', 'cold', 'dynamic']) {
    const input = fixture();
    if (variant === 'small') input.camera.apertureDiameter = .02;
    if (variant === 'cold') input.historyAvailable = false;
    if (variant === 'dynamic') {
      input.camera.apertureDiameter = .02;
      input.dynamicBounds = [{ current: { min: [-.1, 0, 3], max: [.2, .5, 4] }, previous: { min: [-.2, 0, 3], max: [.1, .5, 4] } }];
      input.lights = [{ min: [-1, 3, 2], max: [1, 4, 3] }]; input.receiverPlanes = [{ normal: [0, 1, 0], constant: .5 }];
    }
    assert.deepEqual(support(input), prior(input));
    assert.deepEqual(support({ ...input, maxDilationRadius: 384 }), prior(input));
  }
});
