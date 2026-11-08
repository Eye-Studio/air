import test from 'node:test';
import assert from 'node:assert/strict';
import { planCharacterBackground } from '../engine/render/character-background-plan.mjs';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';

function fixture() {
  const bvh = new Float32Array(24); bvh.set([0, 0, 1, 1, 0, 0, 1, 0]);
  const uniform = Buffer.alloc(512);
  uniform.writeFloatLE(-1, 98 * 4); uniform.writeFloatLE(8, 99 * 4);
  uniform.writeFloatLE(.2, 10 * 4); uniform.writeFloatLE(2, 11 * 4);
  uniform.writeFloatLE(1, 76 * 4); uniform.writeFloatLE(1, 81 * 4);
  return { bvh, uniform, margin: .01 };
}

test('strict whole-root bound includes aperture radius/margin, with no mutation', () => {
  const input = fixture(), before = { bvh: input.bvh.slice(), uniform: Buffer.from(input.uniform) };
  const result = planCharacterBackground(input);
  assert.equal(result.admitted, true); assert.equal(result.reason, 'whole-character-strictly-near');
  assert.ok(result.maxDistance >= 1); assert.equal(result.apertureRadius, Math.fround(.2) / 2);
  assert.ok(result.lensRadiusBound >= result.apertureRadius);
  assert.equal(result.margin, .01); assert.equal(result.focusDistance, 2); assert.ok(Object.isFrozen(result));
  assert.deepEqual(input.bvh, before.bvh); assert.deepEqual(input.uniform, before.uniform);
  input.bvh[0] = 100; input.uniform.fill(0); assert.equal(result.admitted, true);
});

test('focus contact, intersection or aperture reaching focus rejects admission rather than changing optics', () => {
  for (const focus of [.5, 1]) {
    const input = fixture(); input.uniform.writeFloatLE(0, 40); input.uniform.writeFloatLE(focus, 44); input.margin = 0;
    const result = planCharacterBackground(input); assert.equal(result.admitted, false);
    assert.equal(result.reason, 'focus-contact-or-character-not-wholly-near');
  }
  const input = fixture(); input.uniform.writeFloatLE(2, 40); assert.equal(planCharacterBackground(input).admitted, false);
});

test('individually normalized parallel axes require sqrt-two lens support; raw basis length is not lens scale', () => {
  const orthogonal = fixture(); orthogonal.uniform.writeFloatLE(.4, 40); orthogonal.uniform.writeFloatLE(1.25, 44);
  const normal = planCharacterBackground(orthogonal); assert.equal(normal.admitted, true);
  const parallel = { ...orthogonal, uniform: Buffer.from(orthogonal.uniform) };
  parallel.uniform.writeFloatLE(1, 80 * 4); parallel.uniform.writeFloatLE(0, 81 * 4);
  const result = planCharacterBackground(parallel); assert.equal(result.admitted, false);
  assert.ok(result.lensRadiusBound >= result.apertureRadius * Math.sqrt(2));
  parallel.uniform.writeFloatLE(-3, 80 * 4);
  assert.equal(planCharacterBackground(parallel).admitted, false, 'antiparallel axes have the same norm bound');
  orthogonal.uniform.writeFloatLE(10, 76 * 4); orthogonal.uniform.writeFloatLE(.25, 81 * 4);
  assert.equal(planCharacterBackground(orthogonal).admitted, true, 'getters normalize each nonzero axis');
});

test('actual frame16/32/48 full posed roots independently agree with eight-corner near classification', async t => {
  const { frames } = await loadOpticalLabMotionFrames();
  const results = [];
  for (const n of [16, 32, 48]) {
    const frame = frames[n - 1], bvh = frame.buildBvh(), result = planCharacterBackground({ bvh, uniform: frame.uniform });
    const camera = [4, 5, 6].map(word => frame.uniform.readFloatLE(word * 4));
    let distance = 0;
    for (let corner = 0; corner < 8; corner++) {
      const delta = camera.map((v, axis) => bvh[axis + (((corner >> axis) & 1) ? 4 : 0)] - v);
      distance = Math.max(distance, Math.sqrt(delta.reduce((s, v) => s + v * v, 0)));
    }
    assert.ok(result.maxDistance >= distance - 1e-14 && result.maxDistance - distance < 1e-9);
    assert.equal(result.admitted, distance + result.lensRadiusBound + .01 < frame.uniform.readFloatLE(44));
    results.push({ frame: n, ...result });
  }
  t.diagnostic(JSON.stringify(results));
});

test('malformed metadata, nonfinite/over-domain roots and invalid uniform views reject', () => {
  const cases = [
    x => { x.bvh = new Float32Array(0); }, x => { x.bvh = x.bvh.subarray(0, 23); },
    x => { x.bvh[0] = NaN; }, x => { x.bvh[20] = Infinity; }, x => { x.bvh[0] = 1001; },
    x => { x.bvh[0] = 2; }, x => { x.bvh[3] = 0; }, x => { x.bvh[7] = -1; },
    x => x.uniform.writeFloatLE(-1.5, 98 * 4), x => x.uniform.writeFloatLE(9, 99 * 4),
    x => x.uniform.writeFloatLE(NaN, 4 * 4), x => x.uniform.writeFloatLE(1001, 6 * 4),
    x => x.uniform.writeFloatLE(0, 76 * 4), x => x.uniform.writeFloatLE(0, 81 * 4),
    x => x.uniform.writeFloatLE(NaN, 77 * 4), x => x.uniform.writeFloatLE(Infinity, 82 * 4),
    x => x.uniform.writeFloatLE(1001, 80 * 4),
    x => x.uniform.writeFloatLE(-1, 40), x => x.uniform.writeFloatLE(0, 44),
    x => { x.uniform = new Uint8Array(399); }, x => { x.uniform = null; },
    x => { x.margin = -1; }, x => { x.margin = Infinity; }, x => { x.margin = '0'; }
  ];
  for (const change of cases) { const input = fixture(); change(input); assert.throws(() => planCharacterBackground(input)); }
  if (typeof SharedArrayBuffer === 'function') {
    const input = fixture(); input.bvh = new Float32Array(new SharedArrayBuffer(96));
    assert.throws(() => planCharacterBackground(input), /nonshared/);
    input.bvh = fixture().bvh; input.uniform = new Uint8Array(new SharedArrayBuffer(512));
    assert.throws(() => planCharacterBackground(input), /nonshared/);
  }
  const input = fixture(), backing = new Uint8Array(528); backing.set(input.uniform, 8);
  assert.deepEqual(planCharacterBackground({ ...input, uniform: backing.subarray(8, 520) }), planCharacterBackground(input));
});
