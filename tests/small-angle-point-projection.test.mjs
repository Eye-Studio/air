import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { installSmallAnglePointProjection } from '../tools/candidates/small-angle-point-projection.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, builder, manifest } = await loadRayTransport('specular');
const scalar = ray.createGlobalReliefWGSL();
const candidate = installSmallAnglePointProjection(scalar, builder.functionRange);
const original = builder.functionRange(scalar, 'pointHeightCoordinate');
const helper = builder.functionRange(candidate, 'pointProjectionAtan2').text;
const f = Math.fround;

// Explicit f32 operation model; GPU reassociation/FTZ and atan2 accuracy remain
// separate gates. The reference uses Math.atan2 on the same f32 input values.
function modeled(y, x) {
  y = f(y); x = f(x);
  if (x > 0 && x < f(1e20) && Math.abs(y) <= f(x / 4096)) {
    const q = f(y / x);
    if (q === 0) return { value: q, fast: true };
    const q2 = f(q * q);
    const value = f(q + f(f(q * q2) * f(f(-1 / 3) + f(q2 / 5))));
    return { value, fast: true };
  }
  return { value: f(Math.atan2(y, x)), fast: false };
}

test('pure pinned transform changes only two calls in the canonical coordinate function plus one helper', () => {
  assert.equal(installSmallAnglePointProjection(scalar, builder.functionRange), candidate);
  const module = readFileSync(new URL('../tools/candidates/small-angle-point-projection.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\b|\bfetch\b|\bprocess\b|\bwindow\b|\bdocument\b/);
  const changed = builder.functionRange(candidate, 'pointHeightCoordinate').text;
  assert.equal(changed.replaceAll('pointProjectionAtan2(', 'atan2('), original.text);
  assert.equal(candidate.replace(helper + '\n', '').replace(changed, original.text), scalar);
  assert.equal((helper.match(/atan2\(/g) || []).length, 1);
  assert.match(helper, /if \(x > 0\.0 && x < 1e20 && abs\(y\) <= x \/ 4096\.0\) \{\s*let q = y \/ x;/);
  assert.match(helper, /if \(q == 0\.0\) \{ return q; \}/);
  assert.match(helper, /return q \+ q \* q2 \* \(-1\.0 \/ 3\.0 \+ q2 \/ 5\.0\)/);
  assert.throws(() => installSmallAnglePointProjection(candidate, builder.functionRange), /Unmodified/);
  assert.throws(() => installSmallAnglePointProjection(scalar.replace('let correction =', 'let correctionDrift ='), builder.functionRange), /drift/);
  assert.throws(() => installSmallAnglePointProjection(scalar, () => ({ ...original, start: original.start + 1 })), /drift/);
});

test('fallback preserves quadrants, signed zero, NaNs, infinities and nonpositive denominators', () => {
  for (const y of [-Infinity, -2, -0, 0, 2, Infinity, NaN]) {
    for (const x of [-Infinity, -2, -0, 0, 2, Infinity, NaN, f(1e20)]) {
      const actual = modeled(y, x), expected = f(Math.atan2(f(y), f(x)));
      if (!actual.fast) assert.ok(Object.is(actual.value, expected), `atan2(${y},${x}) fallback`);
      if (!(f(x) > 0 && f(x) < f(1e20))) assert.equal(actual.fast, false);
    }
  }
  assert.ok(Object.is(modeled(-0, 6371000).value, -0));
  assert.ok(Object.is(modeled(0, 6371000).value, 0));
  assert.equal(modeled(1, 1).fast, false);
  assert.equal(modeled(-1, 1).fast, false);
  assert.equal(modeled(f(1 / 4096), 1).fast, true);
  assert.equal(modeled(f(1 / 4096 + 2 ** -35), 1).fast, false);
});

test('dense f32 domain has a conservative angular bound with Earth-only arc-length reporting', t => {
  const u = 2 ** -24, eta = 2 ** -150;
  const nominalLimit = 1 / 4096;
  // A rounded subnormal x/4096 can admit ratios approaching 1/2048.
  // For normal thresholds the ratio is <=(1+u)/4096. This envelope covers both.
  const ratioEnvelope = (1 + u) / 2048;
  const truncation = ratioEnvelope ** 7 / 7;
  // Division, polynomial operations and reference rounding are bounded by a
  // conservative 16*u*T envelope, plus absolute subnormal rounding allowances.
  const bound = truncation + 16 * u * ratioEnvelope + 16 * eta;
  const xs = [2 ** -149, 2048 * 2 ** -149, 2049 * 2 ** -149, 4095 * 2 ** -149,
    2 ** -126, 2 ** -100, 2 ** -40, 1, 4096, 6371000, 1e12, f(1e20) * (1 - 2 ** -23)];
  let maximum = 0, count = 0, differences = 0;
  for (const rawX of xs) {
    const x = f(rawX), edge = f(x / 4096);
    for (let i = -4096; i <= 4096; i++) {
      const y = f(edge * (i / 4096)), result = modeled(y, x);
      assert.equal(result.fast, true);
      const expected = f(Math.atan2(y, x)), error = Math.abs(result.value - expected);
      assert.ok(error <= bound, `${y}/${x}: ${error} > ${bound}`);
      assert.ok(Math.abs(y / x) <= ratioEnvelope);
      maximum = Math.max(maximum, error); count++;
      if (!Object.is(result.value, expected)) differences++;
    }
  }
  assert.ok(differences > 0, 'do not turn an approximation into a bit-exact claim');
  t.diagnostic(JSON.stringify({ scope: 'CPU f32 operations; not GPU roots/normals/shadows or photo quality',
    samples: count, differences, maximumAngularErrorRadians: maximum,
    nominalTruncationRadians: nominalLimit ** 7 / 7, guardedTruncationRadians: truncation,
    conservativeAngularBoundRadians: bound,
    earthOnlyRadiusMetres: 6371000, earthOnlyMaximumArcErrorMetres: maximum * 6371000,
    earthOnlyConservativeArcBoundMetres: bound * 6371000 }));
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('complete derived scalar SpecularExpand passes Naga only', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const graph = manifest.buildSpecularTransportWGSL(ray,
    { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
  const source = installSmallAnglePointProjection(graph.files['specular-expand.wgsl'], builder.functionRange);
  assert.doesNotMatch(source, /GlobalReliefCursor|queuedReliefNext/);
  const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
