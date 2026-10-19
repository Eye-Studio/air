import test from 'node:test';
import assert from 'node:assert/strict';
import { referenceOrbitalShellBoundary as reference, orbitalShellBoundaryCases } from '../tools/orbital-shell-reference.mjs';

const base = { origin: [124.9, 0, 0], direction: [1, 0, 0],
  majorRadius: 6571000, radius: 125, feature: 'inner', tMin: 0, tMax: 0.5 };
const close = (a, b, tolerance = 2e-11) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('radial two-interface travel retains the physical 8 cm wall', () => {
  const inner = reference(base);
  const outer = reference({ ...base, radius: 125.08, feature: 'outer' });
  close(inner.t, 0.1);
  close(outer.t - inner.t, 0.08);
  assert.deepEqual(inner.normal, [-1, -0, -0]);
  assert.deepEqual(outer.normal, [1, 0, 0]);
  const inward = reference({ ...base, origin: [125.2, 0, 0], direction: [-1, 0, 0] });
  close(inward.t, 0.2);
});

test('oblique pole crossing matches an independent circle quadratic', () => {
  const direction = [0.6, 0.8, 0];
  const origin = [0, 124.9, 0];
  const b = origin[1] * direction[1];
  const expected = (125 ** 2 - origin[1] ** 2) / (Math.sqrt(b * b + 125 ** 2 - origin[1] ** 2) + b);
  close(reference({ ...base, origin, direction }).t, expected);
});

test('stationary bracketing finds tangencies and extremely narrow root pairs', () => {
  const tangent = reference({ ...base, origin: [125, -0.234567, 0], direction: [0, 1, 0] });
  close(tangent.t, 0.234567);
  const x = 125 - 1e-10;
  const halfChord = Math.sqrt((125 - x) * (125 + x));
  const hit = reference({ ...base, origin: [x, -0.234567, 0], direction: [0, 1, 0] });
  close(hit.t, 0.234567 - halfChord, 2e-8);
  assert.equal(reference({ ...base, origin: [125 + 1e-9, -0.234567, 0], direction: [0, 1, 0] }), null);
});

test('clipping selects the second root rather than shifting the original eye', () => {
  const x = Math.sqrt(125 ** 2 - 0.1 ** 2);
  const ray = { ...base, origin: [x, -0.2, 0], direction: [0, 1, 0] };
  close(reference(ray).t, 0.1, 1e-8);
  close(reference({ ...ray, tMin: 0.2 }).t, 0.3, 1e-8);
  assert.equal(reference({ ...ray, tMin: 0.15, tMax: 0.25 }), null);
});

test('closed endpoints and near-zero distances are retained without an epsilon launch', () => {
  close(reference({ ...base, origin: [125, 0, 0], tMax: 0 }).t, 0);
  close(reference({ ...base, origin: [124.5, 0, 0] }).t, 0.5);
  close(reference({ ...base, origin: [125 - 1e-9, 0, 0] }).t, 1e-9);
  assert.equal(reference({ ...base, tMax: 0.09 }), null);
});

test('invalid input fails explicitly rather than extending the bounded interval', () => {
  for (const patch of [{ tMin: -1e-9 }, { tMax: 0.500001 }, { tMin: 0.3, tMax: 0.2 },
    { direction: [2, 0, 0] }, { direction: [0, 0, 0] }, { radius: 0 },
    { majorRadius: Infinity }, { feature: 'unknown' }, { origin: [NaN, 0, 0] }]) {
    assert.throws(() => reference({ ...base, ...patch }));
  }
});

test('paired f32 interfaces use uploaded radii, not an unquantized wall constant', () => {
  const cases = orbitalShellBoundaryCases();
  const inner = cases.find(c => c.name === 'cavity-to-inner');
  const outer = cases.find(c => c.name === 'cavity-to-outer');
  close(reference(outer).t - reference(inner).t, Math.fround(125.08) - 125);
  assert.equal(new Set(cases.map(c => c.name)).size, cases.length);
  inner.origin[0] = 0;
  assert.notEqual(orbitalShellBoundaryCases()[0].origin[0], 0);
});

test('GPU status metadata preserves geometric hits and misses for unresolved cases', () => {
  for (const input of orbitalShellBoundaryCases()) {
    const unresolved = /tangent|near-zero|clip-endpoint|rational-cancellation-clip-root/.test(input.name);
    assert.equal(input.expectedStatus, unresolved ? 2 : input.expectedHit ? 1 : 0, input.name);
    assert.equal(typeof input.feature, 'string');
  }
  const cases = orbitalShellBoundaryCases();
  assert.equal(cases.find(c => c.name === 'tube-tangent-inner').expectedHit, true);
  assert.equal(cases.find(c => c.name === 'tangent-miss-inner').expectedHit, false);
});

test('rational cancellation counterexample retains its exact positive closed-interval root', () => {
  const input = orbitalShellBoundaryCases().find(c => c.name === 'rational-cancellation-clip-root-outer');
  assert.deepEqual(input, { name: 'rational-cancellation-clip-root-outer',
    origin: [-804.05181884765625, 0, 3949], direction: [1, 0, 0],
    majorRadius: 10000, radius: 8, feature: 'outer', tMin: 0, tMax: 0.5,
    expectedHit: true, expectedStatus: 2 });
  const hit = reference(input);
  assert.ok(hit);
  // Exact dyadic arithmetic for the radial quadratic's constant term, followed
  // by a rationalized positive root; independent of the distance-search oracle.
  const scale = 2n ** 24n;
  const rx = BigInt(input.majorRadius) * scale + BigInt(input.origin[0] * Number(scale));
  const radialSquared = BigInt((input.majorRadius + input.radius) ** 2 - input.origin[2] ** 2);
  const constant = Number(radialSquared * scale * scale - rx * rx) / Number(scale * scale);
  const exactRoot = constant / (Math.sqrt(Number(radialSquared)) + Number(rx) / Number(scale));
  close(hit.t, exactRoot, 2e-12);
  assert.ok(hit.t > 0.00000269 && hit.t < 0.00000270);
  const [x, , z] = input.origin;
  const rho = Math.hypot(input.majorRadius + x, z);
  const profile = (x * (2 * input.majorRadius + x) + z * z) / (rho + input.majorRadius);
  const oldEnvelope = 32 * 2 ** -23 * Math.max(input.radius, profile + input.tMax);
  assert.ok(input.radius - profile > 0);
  assert.ok(input.radius - profile < oldEnvelope, 'clip-root uncertainty must not become a miss');
});

test('1 mm inside-glass starts certify a bracket and reject a legacy 5 cm cutoff', () => {
  for (const input of orbitalShellBoundaryCases().filter(c => c.name.startsWith('inside-glass-1mm-'))) {
    const hit = reference(input);
    assert.equal(input.expectedHit, true);
    assert.equal(input.expectedStatus, 1);
    assert.ok(hit.t > 0.0009 && hit.t < 0.0011);
    assert.ok(hit.t < 0.05, 'negative-control 5 cm cutoff must discard this hit');
    const startDistance = Math.hypot(input.origin[0], input.origin[1]);
    const endDistance = Math.hypot(input.origin[0] + input.direction[0] * input.tMax, input.origin[1]);
    const envelope = 32 * 2 ** -23 * Math.max(input.radius, startDistance + input.tMax);
    assert.ok(Math.abs(startDistance - input.radius) > envelope);
    assert.ok(Math.abs(endDistance - input.radius) > envelope);
    assert.ok((startDistance - input.radius) * (endDistance - input.radius) < 0);
    assert.ok(1 - input.tMax * (1 / (startDistance - input.tMax)
      + 1 / (input.majorRadius + input.origin[0] - input.tMax)) > 0.25);
    assert.ok(input.origin[0] > 125 && input.origin[0] < Math.fround(125.08));
  }
});

for (const input of orbitalShellBoundaryCases()) {
  test(`f32 fixture: ${input.name}`, () => {
    for (const value of [...input.origin, ...input.direction, input.majorRadius,
      input.radius, input.tMin, input.tMax]) assert.equal(value, Math.fround(value));
    const hit = reference(input);
    assert.equal(hit !== null, input.expectedHit);
    if (!hit) return;
    assert.ok(hit.t >= input.tMin && hit.t <= input.tMax);
    close(Math.hypot(...hit.normal), 1);
    hit.point.forEach((v, i) => close(v, input.origin[i] + input.direction[i] * hit.t));
    const [x, y, z] = hit.point;
    // Independent implicit torus identity avoids subtracting large radii too.
    const q = x * x + z * z + y * y - input.radius * input.radius;
    const implicit = 4 * input.majorRadius ** 2 * (y * y - input.radius ** 2)
      + 4 * input.majorRadius ** 2 * x * x + 4 * input.majorRadius * x * q + q * q;
    assert.ok(Math.abs(implicit) / (4 * input.majorRadius ** 2) < 1e-7);
    const rho = Math.hypot(input.majorRadius + x, z);
    const tubeVector = [x + input.majorRadius * z * z / (rho * (rho + input.majorRadius + x)),
      y, z * (1 - input.majorRadius / rho)];
    const dot = hit.normal.reduce((sum, v, i) => sum + v * tubeVector[i], 0);
    assert.ok(input.feature === 'inner' ? dot < 0 : dot > 0);
  });
}


