import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createReliefWorldQuery } from '../engine/terrain/relief-world-query.mjs';

const f = Math.fround;
const vector = values => Object.fromEntries(['x', 'y', 'z'].map((key, i) => [key, values[i]]));
const components = v => [v.x, v.y, v.z];
const wrappedDifference = (a, b) => Math.abs(((a - b + 180) % 360 + 360) % 360 - 180);

function fixture({ latitude = 37, longitude = 53, radius = 6371000, height = 123.456789 } = {}) {
  const scope = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../engine/terrain/relief-world-frame.js', import.meta.url), 'utf8'), scope);
  let source = Object.freeze({ usable: true, enabled: true, revision: 1 });
  const owner = scope.window.EngineReliefWorldFrame.createOwner({ getSourceState: () => source });
  const lat = latitude * Math.PI / 180, lon = longitude * Math.PI / 180;
  const up = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  const camera = [128.125, -64.25, 32.5];
  const cpu = { camera: vector(camera), bodyCenter: vector(camera.map((v, i) => v - up[i] * (radius + height))),
    cameraHeight: height, radius, renderOrigin: vector([1e12 + .125, -2e11, 3e10]) };
  const packed = { camera: vector(camera.map(f)), bodyCenter: vector(components(cpu.bodyCenter).map(f)),
    cameraHeight: f(height), radius: f(radius), renderOrigin: vector(components(cpu.renderOrigin).map(f)) };
  owner.beginFrame();
  function publish(slot = 0) {
    const ticket = owner.prepare({ slot, cpu, packed });
    assert.ok(ticket, 'fixture must pass the actual owner radial-consistency gate');
    assert.equal(owner.publish(ticket), true);
    return owner.get(slot, { submitted: false });
  }
  const record = publish();
  return { owner, record, cpu, packed, publish, query: createReliefWorldQuery(owner, record),
    changeSource() { source = Object.freeze({ ...source, revision: source.revision + 1 }); } };
}

// Independent scalar F32 execution of the WGSL expressions, not the interval
// producer. Transcendentals here use JS then F32 rounding, not a GPU oracle.
function roundedWorldQuery(frame, position) {
  const add = (a, b) => f(a + b), sub = (a, b) => f(a - b);
  const mul = (a, b) => f(a * b), div = (a, b) => f(a / b);
  const dot = (a, b) => add(add(mul(a[0], b[0]), mul(a[1], b[1])), mul(a[2], b[2]));
  const normalize = a => { const length = f(Math.sqrt(dot(a, a))); return a.map(v => div(v, length)); };
  const camera = components(frame.camera), center = components(frame.bodyCenter);
  const up = normalize(camera.map((v, i) => sub(v, center[i])));
  const d = components(position).map((v, i) => sub(f(v), camera[i]));
  const vertical = dot(d, up), tangent = d.map((v, i) => sub(v, mul(up[i], vertical)));
  const h = add(frame.cameraHeight, vertical), r = frame.radius, tt = dot(tangent, tangent);
  const radial = div(add(mul(h, add(mul(2, r), h)), tt), add(f(Math.sqrt(add(mul(add(r, h), add(r, h)), tt))), r));
  const direction = normalize(up.map((v, i) => add(mul(v, add(r, frame.cameraHeight)), d[i])));
  const degrees = a => mul(a, f(180 / Math.PI));
  return { radial, latitude: degrees(f(Math.asin(Math.max(-1, Math.min(1, direction[1]))))),
    longitude: degrees(f(Math.atan2(direction[0], direction[2]))) };
}

function assertNotAdmitted(result) {
  for (const key of ['runtimeAdmitted', 'gpuErrorCertified', 'rootAdmitted']) assert.equal(result[key], false, key);
}

function assertUnsupported(result, reason) {
  assert.equal(result.kind, 'unsupported');
  assert.equal(result.reason, reason);
  assertNotAdmitted(result);
  assert.equal(result.radialErrorM, undefined, 'unknown is not a zero error');
  assert.equal(result.latitudeErrorDeg, undefined);
  assert.equal(result.longitudeErrorDeg, undefined);
}

test('explicit query position uncertainty is mandatory and must be finite and nonnegative', () => {
  const { query, packed } = fixture();
  for (const positionErrorM of [undefined, null, NaN, Infinity, -1, '0', 2 ** 41]) {
    assertUnsupported(query.evaluate({ position: packed.camera, positionErrorM }), 'explicit-query-position-error-required');
  }
  assertUnsupported(query.evaluate(), 'explicit-query-position-error-required');
  assertUnsupported(query.evaluate({ position: { x: NaN, y: 0, z: 0 }, positionErrorM: 0 }), 'explicit-query-position-error-required');
  assert.equal(query.evaluate({ position: packed.camera, positionErrorM: 0 }).kind, 'engineering-bound');
});

test('factory rejects a forged or no-longer-current record', () => {
  const { owner, record, changeSource } = fixture();
  assert.throws(() => createReliefWorldQuery(owner, { ...record }), /Current owned/);
  changeSource();
  assert.throws(() => createReliefWorldQuery(owner, record), /Current owned/);
});

for (const invalidation of ['source', 'overwrite', 'frame', 'close']) {
  test(`query rejects an actual record after ${invalidation}`, () => {
    const context = fixture();
    if (invalidation === 'source') context.changeSource();
    if (invalidation === 'overwrite') context.publish();
    if (invalidation === 'frame') context.owner.beginFrame();
    if (invalidation === 'close') context.owner.close();
    assertUnsupported(context.query.evaluate({ position: context.packed.camera, positionErrorM: 0 }), 'stale-world-frame');
  });
}

for (const [latitude, longitude] of [[90, 45], [-90, 45], [0, 0], [0, 90], [0, 180]]) {
  test(`polar/longitude-axis domain (${latitude}, ${longitude}) remains unknown`, () => {
    const { query, packed } = fixture({ latitude, longitude, height: 0 });
    assertUnsupported(query.evaluate({ position: packed.camera, positionErrorM: 0 }), 'longitude-intrinsic-unbounded-axis');
  });
}

test('query-body cancellation and uncertainty crossing the center remain unknown', () => {
  const { query, packed } = fixture();
  for (const positionErrorM of [0, 1000]) {
    assertUnsupported(query.evaluate({ position: packed.bodyCenter, positionErrorM }), 'world-query-arithmetic-domain');
  }
});

test('engineering envelopes contain independently rounded F32 world formulas over diverse query domains', () => {
  let checked = 0;
  for (const radius of [100000, 1737400, 6371000, 69911000]) {
    for (const [latitude, longitude] of [[-80, -137], [-45, 179.9], [0, 53], [37, -179.9], [80, 127]]) {
      const { query, record, packed } = fixture({ latitude, longitude, radius });
      for (const offset of [[0, 0, 0], [12.25, -7.5, 3.125], [20000, -30000, 40000]]) {
        const position = vector(components(packed.camera).map((v, i) => f(v + offset[i])));
        const positionErrorM = .125;
        const result = query.evaluate({ position, positionErrorM });
        const label = JSON.stringify({ radius, latitude, longitude, offset });
        assert.equal(result.kind, 'engineering-bound', label);
        assertNotAdmitted(result);
        assert.equal(result.queryProducerCertified, false);
        assert.equal(result.fallbackReason, 'engineering-profile-not-root-certificate');
        assert.equal(result.sourceState, record.sourceState);
        assert.equal(result.slot, record.slot);
        assert.equal(result.frameSerial, record.frameSerial);
        assert.equal(result.viewOrdinal, record.viewOrdinal);
        for (const key of ['radialErrorM', 'latitudeErrorDeg', 'longitudeErrorDeg']) {
          assert.ok(Number.isFinite(result[key]) && result[key] >= 0, `${label}: ${key}`);
        }
        assert.ok(result.latitudeErrorDeg >= .00391 * 180 / Math.PI, 'preserve the engineering intrinsic allowance');
        assert.ok(result.longitudeErrorDeg <= 180);
        for (const envelope of [result.radialHeight, result.latitude]) {
          assert.ok(Number.isFinite(envelope.minimum) && Number.isFinite(envelope.maximum));
          assert.ok(envelope.minimum <= envelope.maximum);
        }
        // Center and all eight corners of the explicit position-error box.
        for (const signs of [[0, 0, 0], ...Array.from({ length: 8 }, (_, mask) => [0, 1, 2].map(i => mask & (1 << i) ? 1 : -1))]) {
          const sample = vector(components(position).map((v, i) => f(v + signs[i] * positionErrorM)));
          const actual = roundedWorldQuery(packed, sample);
          assert.ok(actual.radial >= result.radialHeight.minimum && actual.radial <= result.radialHeight.maximum, `${label}: radial envelope`);
          assert.ok(actual.latitude >= result.latitude.minimum && actual.latitude <= result.latitude.maximum, `${label}: latitude envelope`);
          assert.ok(Math.abs(actual.radial - result.reference.radialHeightM) <= result.radialErrorM, `${label}: radial error`);
          assert.ok(Math.abs(actual.latitude - result.reference.latitudeDeg) <= result.latitudeErrorDeg, `${label}: latitude error`);
          assert.ok(wrappedDifference(actual.longitude, result.reference.longitudeDeg) <= result.longitudeErrorDeg, `${label}: wrapped longitude error`);
          checked++;
        }
      }
    }
  }
  assert.equal(checked, 540);
});

test('caller mutation cannot rewrite the reported explicit query position', () => {
  const { query, packed } = fixture();
  const position = { ...packed.camera };
  const result = query.evaluate({ position, positionErrorM: 0 });
  assert.equal(result.kind, 'engineering-bound');
  position.x += 100;
  assert.equal(result.position.x, packed.camera.x);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.position));
  assertNotAdmitted(result);
});

function rayInputs(origin) {
  return { origin: { ...origin }, direction: { x: .25, y: -.5, z: 2 }, parameter: 17.125,
    originErrorM: .125, directionError: 2 ** -16, parameterError: .03125 };
}

test('ray queries require all three explicit finite nonnegative input errors', () => {
  const { query, packed } = fixture();
  for (const key of ['originErrorM', 'directionError', 'parameterError']) {
    for (const invalid of [undefined, null, NaN, Infinity, -1, '0', 2 ** 41]) {
      assertUnsupported(query.evaluateRay({ ...rayInputs(packed.camera), [key]: invalid }), 'explicit-ray-input-errors-required');
    }
  }
  assertUnsupported(query.evaluateRay(), 'explicit-ray-input-errors-required');
  for (const parameter of [undefined, NaN, Infinity, '1', 2 ** 41]) {
    assertUnsupported(query.evaluateRay({ ...rayInputs(packed.camera), parameter }), 'explicit-ray-input-errors-required');
  }
  const zeroErrors = query.evaluateRay({ ...rayInputs(packed.camera), originErrorM: 0, directionError: 0, parameterError: 0 });
  assert.equal(zeroErrors.kind, 'engineering-bound', 'explicit zero errors are permitted, omission is not');
  assertNotAdmitted(zeroErrors);
});

test('zero nominal ray direction is unsupported even with nonzero direction uncertainty', () => {
  const { query, packed } = fixture();
  for (const directionError of [0, .25]) {
    assertUnsupported(query.evaluateRay({ ...rayInputs(packed.camera), direction: { x: 0, y: 0, z: 0 }, directionError }), 'ray-speed-domain');
  }
});

test('signed fractional ray parameters and nonunit speeds preserve caller parameter units', () => {
  const { query, packed } = fixture();
  for (const direction of [{ x: .25, y: -.5, z: 2 }, { x: -.0625, y: .125, z: .25 }]) {
    for (const parameter of [-123.75, -.125, 0, .375, 2000.5]) {
      const input = { ...rayInputs(packed.camera), direction, parameter };
      const result = query.evaluateRay(input);
      assert.equal(result.kind, 'engineering-bound');
      assert.deepEqual(result.position, vector(components(input.origin).map((o, i) => o + components(direction)[i] * parameter)));
      assert.equal(result.ray.parameter, parameter);
      assert.equal(result.ray.parameterUnit, 'caller-ray-parameter-not-necessarily-metres');
      assert.ok(result.ray.speedUpperBound >= Math.hypot(...components(direction)) + Math.sqrt(3) * input.directionError);
      assertNotAdmitted(result);
      assert.equal(result.queryProducerCertified, false);
      assert.equal(result.fallbackReason, 'engineering-profile-not-root-certificate');
    }
  }
});

test('derived ray position error encloses independent rounded-F32 multiply/add with all caller uncertainties', () => {
  const { query, packed } = fixture();
  const corners = Array.from({ length: 8 }, (_, mask) => [0, 1, 2].map(i => mask & (1 << i) ? 1 : -1));
  const cases = [
    rayInputs(packed.camera),
    { ...rayInputs(packed.camera), parameter: -321.375, direction: { x: -2.5, y: .125, z: .75 } },
    { ...rayInputs(packed.camera), parameter: 0, parameterError: .5 },
    { ...rayInputs(packed.camera), origin: { x: 65536.25, y: -32768.5, z: 16384.125 },
      direction: { x: -64, y: 32, z: -16 }, parameter: 1024, parameterError: .0001 },
  ];
  let checked = 0;
  for (const input of cases) {
    const result = query.evaluateRay(input);
    assert.equal(result.kind, 'engineering-bound');
    assert.ok(Number.isFinite(result.positionErrorM) && result.positionErrorM > 0);
    assertNotAdmitted(result);
    for (const os of corners) for (const ds of corners) for (const ts of [-1, 1]) {
      const parameter = f(input.parameter + ts * input.parameterError);
      const direction = components(input.direction).map((d, i) => f(d + ds[i] * input.directionError));
      const origin = components(input.origin).map((o, i) => f(o + os[i] * input.originErrorM));
      const position = origin.map((o, i) => f(o + f(direction[i] * parameter)));
      position.forEach((value, i) => assert.ok(Math.abs(value - components(result.position)[i]) <= result.positionErrorM,
        `ray-position component ${i}, parameter ${input.parameter}`));
      assert.ok(Math.hypot(...direction) <= result.ray.speedUpperBound);
      checked++;
    }
  }
  assert.equal(checked, 512);
});

test('ray results snapshot inputs without freezing or retaining caller vectors', () => {
  const { query, packed } = fixture();
  const input = rayInputs(packed.camera);
  const before = structuredClone(input);
  const result = query.evaluateRay(input);
  assert.equal(result.kind, 'engineering-bound');
  assert.deepEqual(input, before);
  assert.equal(Object.isFrozen(input.origin), false);
  assert.equal(Object.isFrozen(input.direction), false);
  input.origin.x += 1000;
  input.direction.z = -99;
  input.parameter = -1;
  input.originErrorM = 100;
  assert.deepEqual(result.ray.origin, before.origin);
  assert.deepEqual(result.ray.direction, before.direction);
  assert.equal(result.ray.parameter, before.parameter);
  assert.equal(result.ray.originErrorM, before.originErrorM);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.ray));
  assert.ok(Object.isFrozen(result.ray.origin) && Object.isFrozen(result.ray.direction));
});

for (const invalidation of ['source', 'overwrite', 'frame', 'close']) {
  test(`ray query rejects stale ownership after ${invalidation}`, () => {
    const context = fixture();
    const input = rayInputs(context.packed.camera);
    assert.equal(context.query.evaluateRay(input).kind, 'engineering-bound');
    if (invalidation === 'source') context.changeSource();
    if (invalidation === 'overwrite') context.publish();
    if (invalidation === 'frame') context.owner.beginFrame();
    if (invalidation === 'close') context.owner.close();
    assertUnsupported(context.query.evaluateRay(input), 'stale-world-frame');
  });
}
