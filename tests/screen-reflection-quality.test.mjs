import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeScreenReflectionField as analyze } from './helpers/screen-reflection-quality.mjs';

function words(values) {
  return new Uint32Array(new Float32Array(values).buffer);
}
function fixture(values = [0, 0, 0, 1], options = {}) {
  const reference = words(values);
  return { name: 'scene', bits: 32, width: values.length / 4, height: 1,
    row: values.length * 4, reference, candidate: reference.slice(), ...options };
}
const transfer = c => Math.min(1, Math.max(0, Math.max(c / (1 + c), 0) ** 0.4545));
const linear = d => { const r = d ** (1 / 0.4545); return r / (1 - r); };

test('normal f32, exact dark, alpha-only and raw metrics are distinct', () => {
  const f = fixture([1, 2, 3, 1], { name: 'hdr' });
  f.candidate = words([2, 4, 6, 1]);
  const r = analyze(f);
  assert.equal(r.pass, true);
  assert.equal(r.rawRgb.mae, 2);
  assert.equal(r.rawRgb.rms, Math.sqrt(14 / 3));
  assert.equal(r.rawRgb.max, 3);
  assert.equal(r.counts.rgbRawDifferences, 3);
  assert.equal(r.thresholds, null);
  assert.equal(r.nonzeroHdrRequiredExternally, true);
  const dark = analyze(fixture());
  assert.equal(dark.pass, true);
  assert.deepEqual(dark.dark, { reference: true, candidate: true });
  const alpha = fixture();
  alpha.candidate[3] ^= 1;
  const a = analyze(alpha);
  assert.equal(a.pass, false);
  assert.equal(a.counts.alphaRawDifferences, 1);
  assert.equal(a.rawRgb.max, 0);
});

test('f16 subnormal, signed zero, negative values and exact alpha', () => {
  const reference = new Uint16Array([1, 0x8001, 0x8000, 0x3c00]);
  const f = { name: 'hdr', bits: 16, width: 1, height: 1, row: 8,
    reference, candidate: new Uint16Array([2, 0x8002, 0, 0x3c00]) };
  const r = analyze(f);
  assert.equal(r.pass, true);
  assert.equal(r.rawRgb.max, 2 ** -24);
  assert.equal(r.counts.rgbNumericDifferences, 2);
  assert.equal(r.counts.rgbRawDifferences, 3);
  assert.equal(r.counts.referenceRgbNegative, 1);
  f.candidate[3] ^= 1;
  assert.equal(analyze(f).pass, false);
});

test('negative scene inputs follow canonical transfer, not an input clamp', () => {
  const f = fixture([-2, -1, -0.5, 1]);
  assert.equal(analyze(f).pass, true);
  f.candidate = words([0, 0, 0, 1]);
  const r = analyze(f);
  assert.equal(r.displayRgb.max, 1);
  assert.equal(r.pass, false);
  assert.equal(r.counts.referenceRgbNegative, 3);
});

test('NaN and both infinities reject before transfer, including alpha and identical bits', () => {
  for (const bits of [16, 32]) {
    const invalid = bits === 16 ? [0x7c00, 0xfc00, 0x7e01] : [0x7f800000, 0xff800000, 0x7fc00001];
    for (const name of ['hdr', 'atmosphere', 'scene', 'primary']) {
      for (const value of invalid) for (const component of [0, 3]) {
        const View = bits === 16 ? Uint16Array : Uint32Array;
        const reference = new View(4);
        reference[component] = value;
        const r = analyze({ name, bits, width: 1, height: 1, row: bits / 2,
          reference, candidate: reference.slice() });
        assert.equal(r.pass, false);
        assert.equal(r.counts.referenceNonfinite, 1);
        assert.equal(r.counts.candidateNonfinite, 1);
      }
    }
  }
});

test('padding is excluded across rows and nonzero-offset mapped views', () => {
  for (const bits of [16, 32]) {
    const View = bits === 16 ? Uint16Array : Uint32Array;
    const a = new View(new ArrayBuffer(20 * bits / 8), 2 * bits / 8, 16);
    const b = a.slice();
    a.fill(bits === 16 ? 0x7e00 : 0x7fc00000);
    b.fill(123);
    for (const offset of [0, 8]) { a.fill(0, offset, offset + 4); b.fill(0, offset, offset + 4); }
    const r = analyze({ name: 'primary', bits, width: 1, height: 2, row: 8 * bits / 8, reference: a, candidate: b });
    assert.equal(r.pass, true);
    assert.equal(r.counts.components, 8);
    assert.equal(r.rawRgb.count, 6);
  }
});

test('all control fields reject a one-bit difference, primary is always exact', () => {
  for (const name of ['hdr', 'atmosphere', 'scene', 'primary', 'anything']) {
    const f = fixture([1, 1, 1, 1], { name, kind: 'control' });
    assert.equal(analyze(f).pass, true);
    f.candidate[0] ^= 1;
    assert.equal(analyze(f).pass, false);
    if (!['hdr', 'atmosphere', 'scene'].includes(name)) {
      assert.equal(analyze({ ...f, kind: 'candidate' }).pass, false);
    }
  }
});

test('each declared scene threshold has below/above adversaries', () => {
  // RMS boundary data also violates p999; check each gate as well as the conjunction.
  const cases = [
    { metric: 'mean', n: 3000, changed: 3000, edge: 0.5 / 255 },
    { metric: 'rms', n: 3000, changed: 120, edge: (2 / 255) / Math.sqrt(120 / 3000) },
    { metric: 'p999', n: 3000, changed: 4, edge: 4 / 255 },
    { metric: 'max', n: 3000, changed: 1, edge: 24 / 255 },
  ];
  for (const { metric, n, changed, edge } of cases) {
    for (const factor of [0.99999, 1.00001]) {
      const f = fixture(Array(n / 3 * 4).fill(0));
      const floats = new Float32Array(f.candidate.buffer);
      for (let i = 0; i < changed; i++) floats[Math.floor(i / 3) * 4 + i % 3] = linear(edge * factor);
      const r = analyze(f);
      assert.equal(r.quality[metric], factor < 1, metric);
      assert.equal(r.pass, Object.values(r.quality).every(Boolean), metric);
      if (metric !== 'rms') assert.equal(r.pass, factor < 1, metric);
      assert.equal(r.thresholds[metric], { mean: 0.5 / 255, rms: 2 / 255, p999: 4 / 255, max: 24 / 255 }[metric]);
      assert.ok(Math.abs(r.displayRgb.max - transfer(floats[0])) < 1e-15);
    }
  }
});

test('finite checks are symmetric and cannot be hidden by HDR magnitude or exact alpha', () => {
  for (const name of ['hdr', 'atmosphere', 'scene']) {
    for (const side of ['reference', 'candidate']) {
      const f = fixture([1, 2, 3, 1], { name });
      f[side][0] = 0x7f800000;
      assert.equal(analyze(f).pass, false);
    }
    const f = fixture([1, 2, 3, 1], { name });
    f.candidate[3] ^= 1;
    assert.equal(analyze(f).pass, false);
  }
  const f = fixture([0, 0, 0, 1], { name: 'atmosphere' });
  f.candidate = words([1e30, -1e30, 1e-30, 1]);
  assert.equal(analyze(f).pass, true);
  assert.equal(analyze(f).displayRgb, null);
});

test('nearest-rank p999 counts RGB components, not pixels or alpha', () => {
  const f = fixture(Array(4000).fill(0));
  const floats = new Float32Array(f.candidate.buffer);
  for (let i = 0; i < 3; i++) floats[i] = linear(5 / 255);
  assert.equal(analyze(f).displayRgb.p999, 0);
  floats[4] = linear(5 / 255);
  assert.ok(analyze(f).displayRgb.p999 > 4 / 255);
});

test('invalid descriptors, formats and typed lengths throw, zero-sized data cannot pass', () => {
  for (const override of [
    { bits: 8 }, { bits: '32' }, { width: 0 }, { height: -1 }, { width: 1.5 },
    { width: Number.MAX_SAFE_INTEGER }, { row: 15 }, { row: 18 }, { row: 0 },
    { row: NaN }, { height: Infinity }, { reference: new Float32Array(4) },
    { candidate: new Uint16Array(4) }, { candidate: new Uint32Array(3) },
    { candidate: new Uint32Array(5) }, { name: '' }, { kind: '' },
  ]) assert.throws(() => analyze(fixture(undefined, override)));
  assert.throws(() => analyze(fixture(undefined, { bits: 16, row: 9,
    reference: new Uint16Array(4), candidate: new Uint16Array(4) })));
});
