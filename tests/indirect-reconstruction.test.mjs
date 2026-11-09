import test from 'node:test';
import assert from 'node:assert/strict';
import { INDIRECT_RECONSTRUCTION_POLICY, indirectReconstructionRay as ray,
  indirectReconstructionHit as decode, indirectReconstructionCompatible as compatible,
  reconstructIndirectPixel as reconstruct } from '../engine/render/indirect-reconstruction.mjs';
import { createIndirectReconstructionWGSL } from '../shaders/webgpu/indirect-reconstruction.mjs';

function packet(sign = -1, eye = 0, width = 7, height = 5) {
  const f = new Float32Array(128);
  f.set([width, height, eye]); f.set([1e8, -2e8, 3e8, 60], 4);
  f.set([0, 0, 1], 72); f.set([1, 0, 0], 76); f.set([0, 1, 0], 80);
  f[119] = sign;
  return f;
}
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-10, `${a} != ${b}`));
function fixture({ sign = -1, eye = 0, width = 7, height = 5, alter = () => {},
  albedo = (x, y) => [0.1 + x * 0.08, 0.2 + y * 0.06, 0.8 - x * 0.04],
  incoming = [2, 0.5, 3] } = {}) {
  const frame = packet(sign, eye, width, height), reads = [];
  const loadHit = (x, y) => {
    assert.ok(x >= eye && x < eye + width && y >= 0 && y < height);
    const rd = ray(frame, [x, y]);
    const h = { h0: [0, 0, 1, 10 / rd[2]], h1: [...albedo(x - eye, y), 0.2], h2: [0.5, 0, 0, -1] };
    alter(h, x - eye, y);
    return h;
  };
  const loadSparse = (x, y) => {
    assert.equal((x - eye) % 2, 0, 'poison odd X must not be read');
    assert.equal(y % 2, 0, 'poison odd Y must not be read');
    reads.push([x, y]);
    const h = loadHit(x, y), material = decode(h.h0, h.h1, h.h2);
    return material.diffuse.map((v, i) => v * incoming[i]);
  };
  const base = [0.3, 0.4, 0.5, -0];
  return { frame, reads, base, loadHit, loadSparse,
    run: pixel => reconstruct({ frame, pixel, base, loadHit, loadSparse }) };
}

test('planar constant incoming radiance preserves energy across albedo, edges, stereo and Y conventions', () => {
  assert.equal(INDIRECT_RECONSTRUCTION_POLICY.enabledByDefault, false);
  for (const sign of [-1, 1]) for (const eye of [0, 9]) {
    const f = fixture({ sign, eye }), before = f.frame.slice();
    for (let y = 0; y < 5; y++) for (let x = 0; x < 7; x++) {
      const h = f.loadHit(x + eye, y), d = decode(h.h0, h.h1, h.h2).diffuse;
      const result = f.run([x + eye, y]);
      near(result.color.slice(0, 3), d.map((v, i) => f.base[i] + v * [2, 0.5, 3][i]));
      assert.equal(result.coverage, x % 2 === 0 && y % 2 === 0 ? 1 : 2);
      assert.ok(Object.is(result.color[3], -0));
    }
    assert.deepEqual(f.frame, before);
  }
});

test('normal, parallel depth and identity discontinuities reject instead of bleeding', () => {
  for (const mutation of [
    h => { h.h0[2] = -1; },
    h => { h.h0[3] *= 1.1; },
    h => { h.h2[2] = 1; },
    h => { h.h2[3] = 3; },
  ]) {
    const f = fixture({ alter: (h, x, y) => { if (x % 2 === 0 && y % 2 === 0) mutation(h); } });
    assert.deepEqual(f.run([3, 1]), { color: f.base, coverage: 0 });
  }
});

test('symmetric plane test uses both normals, metric distance and normalized normal threshold', () => {
  const h = decode([0, 0, 5, 1], [1, 1, 1, 0], [1, 0, 0, -1]);
  const s = { ...h, normal: [0.2, 0, Math.sqrt(0.96)] };
  assert.equal(compatible(h, s, [0, 0, 0], [1, 0, 0]), false);
  assert.equal(compatible(h, h, [0, 0, 0], [1, 0, 0.009]), true);
  assert.equal(compatible(h, h, [0, 0, 0], [1, 0, 0.011]), false);
  assert.equal(compatible(h, { ...h, normal: [0.4, 0, Math.sqrt(0.84)] }, [0, 0, 0], [0, 0, 0]), false);
});

test('black source channels cannot explain nonzero target channels; weights are per-channel', () => {
  const f = fixture({ albedo: (x, y) => x % 2 === 0 && y % 2 === 0 ? [0, 1, 1] : [1, 1, 1] });
  assert.equal(f.run([3, 1]).coverage, 0);
  const black = fixture({ albedo: () => [0, 1, 1] });
  assert.equal(black.run([3, 1]).coverage, 2);
  near(black.run([3, 1]).color.slice(0, 3), [0.3, 0.4 + 0.836 * 0.5, 0.5 + 0.836 * 3]);
  const mixed = fixture({ albedo: x => x === 2 ? [1, 0, 1] : [0, 1, 1] });
  assert.equal(mixed.run([3, 1]).coverage, 2);
  near(mixed.run([3, 1]).color.slice(0, 3), [0.3, 0.4 + 0.836 * 0.5, 0.5 + 0.836 * 3]);
});

test('bypass, invalid/uncovered, sampled identity and alpha coverage contracts', () => {
  for (const mutate of [h => { h.h0[3] = -1; }, h => { h.h2[2] = 4; },
    h => { h.h2[2] = 8; }, h => { h.h2[1] = 1; }]) {
    const f = fixture({ alter: mutate });
    assert.deepEqual(f.run([2, 2]), { color: f.base, coverage: 3 });
    assert.deepEqual(f.run([3, 1]), { color: f.base, coverage: 3 });
    assert.equal(f.reads.length, 0);
  }
  for (const mutate of [h => { h.h0[0] = NaN; }, h => { h.h0[3] = Infinity; },
    h => { h.h0.splice(0, 3, 0, 0, 0); }, h => { h.h2[2] = 0.5; }]) {
    const f = fixture({ alter: mutate });
    assert.equal(f.run([3, 1]).coverage, 0);
  }
  const f = fixture();
  for (const pixel of [[-1, 0], [7, 0], [0, 5], [0.5, 0]]) assert.equal(f.run(pixel).coverage, 0);
  const h = f.loadHit(2, 2), expected = f.loadSparse(2, 2).map((v, i) => v + f.base[i]);
  near(f.run([2, 2]).color.slice(0, 3), expected);
  for (const gi of [[NaN, 1, 1], [Infinity, 1, 1], [-1, 0, 0], [1e10, 1e10, 1e10]]) {
    assert.equal(reconstruct({ ...f, pixel: [3, 1], loadSparse: () => gi }).coverage, 0);
    assert.equal(reconstruct({ ...f, pixel: [2, 2], loadSparse: () => gi }).coverage, 0);
  }
  assert.ok(h);
});

test('rigid and character material normalization matches loadPrimaryHit and regular sphere identity', () => {
  const rigid = decode([0, 0, 1, 2], [0, 0, 0, 1], [0, 9, 80, -2.4]);
  near(rigid.diffuse, [0.9672, 0.9672, 0.9672]);
  assert.equal(rigid.bypass, false); assert.equal(rigid.sphereId, -1);
  const character = decode([0, 0, 1, 2], [1, 1, 1, 0], [0, 9, 18, -1]);
  assert.equal(character.bypass, false);
  assert.equal(compatible(rigid, { ...rigid, sphereId: -3 }, [0, 0, 2], [0, 0, 2]), true);
  const regular = { ...rigid, flags: 0, sphereId: 1 };
  assert.equal(compatible(regular, { ...regular, sphereId: 2 }, [0, 0, 2], [0, 0, 2]), false);
});

test('emission bypass matches canonical pathIndirect strict 0.001 threshold', () => {
  for (const emission of [0, 0.0005, 0.001, 0.00101]) {
    const f = fixture({ alter: h => { h.h2[1] = emission; } });
    assert.equal(f.run([2, 2]).coverage, emission > 0.001 ? 3 : 1);
    assert.equal(f.run([3, 1]).coverage, emission > 0.001 ? 3 : 2);
  }
  assert.match(createIndirectReconstructionWGSL(), /emission > 0\.001/);
});

test('canonical metric distance cutoff admits below 80 and bypasses at or above 80', () => {
  for (const distance of [79.999, 80, 80.001]) {
    const f = fixture({ alter: h => { h.h0[3] = distance; } });
    const sampled = f.run([2, 2]);
    assert.equal(sampled.coverage, distance >= 80 ? 3 : 1);
    const interpolated = f.run([3, 1]);
    assert.equal(interpolated.coverage, distance >= 80 ? 3 : 2);
    if (distance >= 80) {
      assert.deepEqual(sampled.color, f.base); assert.deepEqual(interpolated.color, f.base);
      assert.equal(f.reads.length, 0);
    }
  }
  assert.match(createIndirectReconstructionWGSL(), /a\.w >= 80\.0/);
});

test('sources at or beyond 80 cannot supply GI to an eligible receiver', () => {
  for (const distance of [80, 80.001]) {
    const f = fixture({ alter: (h, x, y) => {
      h.h0[3] = x % 2 === 0 && y % 2 === 0 ? distance : 79.999;
    } });
    assert.deepEqual(f.run([3, 1]), { color: f.base, coverage: 0 });
    assert.equal(f.reads.length, 0);
  }
});

test('no valid neighbor is missing even for black targets; invalid rays and poisoned sources stay missing', () => {
  for (const mutate of [h => { h.h2[2] = 4; }, h => { h.h2[2] = 8; },
    h => { h.h2[1] = 2; }, h => { h.h0[3] = -1; }, h => { h.h0[0] = NaN; }]) {
    const f = fixture({ albedo: () => [0, 0, 0], alter: (h, x, y) => {
      if (x % 2 === 0 && y % 2 === 0) mutate(h);
    } });
    assert.deepEqual(f.run([3, 1]), { color: f.base, coverage: 0 });
    assert.equal(f.reads.length, 0);
  }
  const tiny = fixture({ width: 1, height: 1 });
  assert.equal(tiny.run([0, 0]).coverage, 1);
  for (const field of [7, 72, 76, 80, 119]) {
    const f = fixture();
    const targetHit = f.loadHit(3, 1);
    f.frame[field] = NaN;
    assert.equal(reconstruct({ ...f, pixel: [3, 1], loadHit: () => targetHit }).coverage, 0);
  }
  const f = fixture({ albedo: () => [0, 0, 0] });
  assert.equal(reconstruct({ ...f, pixel: [3, 1], loadSparse: () => [NaN, NaN, NaN] }).coverage, 0);
});

test('camera rays use exact half-pixel, eye, height and degree FOV convention', () => {
  const browser = packet(-1, 11, 7, 5), native = packet(1, 11, 7, 5);
  near(ray(browser, [14, 2]), [0, 0, 1]);
  const scale = Math.tan(Math.PI / 6), v = [3 / 5 * scale, -2 / 5 * scale, 1];
  near(ray(browser, [17, 4]), v.map(x => x / Math.hypot(...v)));
  near(ray(native, [17, 0]), ray(browser, [17, 4]));
  near(ray(packet(-1), [6, 4]), ray(browser, [17, 4]));
  browser[119] = 0; assert.equal(ray(browser, [14, 2]), null);
});

test('shader factory exposes only the agreed 512B uniform/six-texture/coverage ABI', () => {
  const source = createIndirectReconstructionWGSL();
  assert.equal(source, createIndirectReconstructionWGSL());
  assert.match(source, /frame: array<vec4f, 32>/);
  assert.match(source, /@compute @workgroup_size\(8, 8\)\s*fn indirectReconstructMain/);
  assert.equal((source.match(/var \w+: texture_storage_2d/g) || []).length, 6);
  assert.deepEqual([...source.matchAll(/@group\((\d)\) @binding\((\d)\)/g)].map(m => [m[1], m[2]]),
    [['0', '0'], ...Array.from({ length: 7 }, (_, i) => ['1', String(i)])]);
  assert.match(source, /var<storage, read_write> coverage: array<u32>/);
  assert.match(source, /vec4f\(rgb, original.a\)/);
  assert.match(source, /u.frame\[29\].w/);
  assert.doesNotMatch(source, /\b(?:let|const|var(?:\s*<[^>]*>)?)\s+target\b/,
    'target is a WGSL reserved keyword, not a legal declaration name');
  assert.doesNotMatch(source, /\btarget\b/);
  // Source contract assertions, NOT WGSL compilation or GPU validation.
});
