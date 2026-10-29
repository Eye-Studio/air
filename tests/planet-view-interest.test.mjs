import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const world = scope.window.EngineWorld;
const body = { radius: 6371000, center: { x: 0, y: 0, z: 0 } };
const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('nadir view retains camera geographic interest and physical range', () => {
  for (const [lat, lon] of [[46.5, 9.5], [-32.6, -70], [0, 179.99], [90, 0], [-90, 0]]) {
    const frame = world.geographicFrame({ lat, lon, height: 200000 }, body);
    const interest = world.surfaceViewInterest(frame.origin,
      { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, body);
    assert.equal(interest.target, 'surface');
    near(interest.lat, lat); near(interest.lon, lon); near(interest.distance, 200000, 1e-6);
  }
});

test('oblique view requests the visible ground rather than the camera subpoint', () => {
  const position = { x: 0, y: 0, z: body.radius + 200000 };
  const groundAngle = 0.05;
  const target = { x: body.radius * Math.sin(groundAngle), y: 0,
    z: body.radius * Math.cos(groundAngle) };
  const forward = { x: target.x, y: 0, z: target.z - position.z };
  const result = world.surfaceViewInterest(position, forward, body);
  near(result.lat, 0); near(result.lon, groundAngle * 180 / Math.PI);
  near(result.distance, Math.hypot(forward.x, forward.z), 1e-6);
  assert.ok(result.distance > 200000);
  assert.ok(Math.abs(result.lon) > 2, 'old subpoint selection would remain at longitude zero');
});

test('sky and below-datum cameras retain local fallback instead of far-side detail', () => {
  for (const [height, direction] of [[200000, { x: 0, y: 0, z: 1 }],
    [200000, { x: 1, y: 0, z: 0 }], [-100, { x: 0, y: 0, z: -1 }]]) {
    const result = world.surfaceViewInterest({ x: 0, y: 0, z: body.radius + height }, direction, body);
    assert.equal(result.target, 'camera'); near(result.lat, 0); near(result.lon, 0);
    near(result.distance, Math.max(0, height));
  }
});

test('body-local selection remains stable at astronomical centers and supports WGS84', () => {
  for (const geodeticModel of ['sphere', 'wgs84']) {
    const translated = { ...body, geodeticModel, center: { x: 1e12, y: -1e12, z: 1e12 } };
    const base = { ...body, geodeticModel };
    const geo = { lat: 48, lon: 12, height: 100000 };
    const a = world.geographicFrame(geo, base), b = world.geographicFrame(geo, translated);
    const forward = { x: a.east.x * 0.5 - a.up.x, y: a.east.y * 0.5 - a.up.y,
      z: a.east.z * 0.5 - a.up.z };
    const expected = world.surfaceViewInterest(a.origin, forward, base);
    const actual = world.surfaceViewInterest(b.origin, forward, translated);
    near(actual.lat, expected.lat, 1e-8); near(actual.lon, expected.lon, 1e-8);
    near(actual.distance, expected.distance, 0.001);
  }
});

test('oblique WGS84 interest agrees with an independently specified surface target', () => {
  const earth = { ...body, geodeticModel: 'wgs84' };
  const eye = world.latLonToWorld({ lat: 44, lon: 178, height: 250000 }, earth);
  const target = world.latLonToWorld({ lat: 45, lon: -179, height: 0 }, earth);
  const forward = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
  const actual = world.surfaceViewInterest(eye, forward, earth);
  near(actual.lat, 45); near(actual.lon, -179);
  near(actual.distance, Math.hypot(forward.x, forward.y, forward.z), 1e-6);
});

test('invalid directions are rejected without poisoning residency coordinates', () => {
  for (const forward of [{ x: 0, y: 0, z: 0 }, { x: NaN, y: 0, z: -1 }, { x: Infinity, y: 1, z: 0 }]) {
    assert.throws(() => world.surfaceViewInterest({ x: 0, y: 0, z: body.radius + 10 }, forward, body), /direction/);
  }
});

test('production half-NDC footprint contains independently traced corner rays', () => {
  const frame = world.geographicFrame({ lat: 46.5, lon: 9.5, height: 4500 }, body);
  const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, right: frame.east, up: frame.north };
  const fovDegrees = 120, aspect = 1.3;
  const bounds = world.surfaceViewFootprint(frame.origin, basis, body, { fovDegrees, aspect });
  assert.ok(bounds);
  const scale = Math.tan(Math.PI / 3);
  for (const x of [-.5, .5]) for (const y of [-.5, .5]) {
    const ray = {};
    for (const axis of ['x', 'y', 'z']) ray[axis] = basis.forward[axis] + x * aspect * scale * basis.right[axis] + y * scale * basis.up[axis];
    const point = world.surfaceViewInterest(frame.origin, ray, body);
    assert.ok(point.lat >= bounds.latMin - 1e-10 && point.lat <= bounds.latMax + 1e-10);
    assert.ok(point.lon >= bounds.lonMin - 1e-10 && point.lon <= bounds.lonMax + 1e-10);
  }
  assert.equal(world.surfaceViewFootprint(frame.origin, { ...basis, forward: frame.up }, body, { fovDegrees, aspect }), null);
});

// Independent quadratic oracle: no EngineWorld intersection or coordinate helpers.
function shellDistance(origin, direction, radius) {
  const projection = origin.x * direction.x + origin.y * direction.y + origin.z * direction.z;
  const constant = origin.x ** 2 + origin.y ** 2 + origin.z ** 2 - radius ** 2;
  const discriminant = projection ** 2 - constant;
  if (discriminant < 0) return null;
  const roots = [-projection - Math.sqrt(discriminant), -projection + Math.sqrt(discriminant)];
  return roots.find(distance => distance >= 0) ?? null;
}

function sphericalEndpoint(origin, direction, distance) {
  const x = origin.x + direction.x * distance;
  const y = origin.y + direction.y * distance;
  const z = origin.z + direction.z * distance;
  return { lat: Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI,
    lon: Math.atan2(x, z) * 180 / Math.PI };
}

test('terrain query selects an elevated shell using normalized body-local rays', () => {
  const position = { x: 0, y: 0, z: body.radius + 200000 };
  const forward = { x: 3, y: 1, z: -8 };
  const length = Math.hypot(forward.x, forward.y, forward.z);
  const direction = { x: forward.x / length, y: forward.y / length, z: forward.z / length };
  const distance = shellDistance(position, direction, body.radius + 35000);
  assert.ok(distance > 0);
  const expected = sphericalEndpoint(position, direction, distance);
  let calls = 0;
  const actual = world.surfaceViewInterest(position, forward, body, (origin, ray) => {
    calls++;
    for (const axis of ['x', 'y', 'z']) {
      assert.equal(origin[axis], position[axis]);
      near(ray[axis], direction[axis], 1e-15);
    }
    near(Math.hypot(ray.x, ray.y, ray.z), 1, 1e-15);
    return shellDistance(origin, ray, body.radius + 35000);
  });
  assert.equal(calls, 1);
  assert.equal(actual.target, 'surface');
  near(actual.distance, distance, 1e-6);
  near(actual.lat, expected.lat); near(actual.lon, expected.lon);
  const analytic = world.surfaceViewInterest(position, forward, body);
  assert.ok(analytic.distance - actual.distance > 30000);
});

test('terrain distance reconstructs an independent oblique endpoint in the same body model', () => {
  for (const geodeticModel of ['sphere', 'wgs84']) {
    const earth = { ...body, geodeticModel };
    const lat = 42 * Math.PI / 180, lon = 13 * Math.PI / 180, height = 2500;
    const a = geodeticModel === 'wgs84' ? 6378137 : body.radius;
    const e2 = geodeticModel === 'wgs84' ? (1 / 298.257223563) * (2 - 1 / 298.257223563) : 0;
    const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    const endpoint = { x: (n + height) * Math.cos(lat) * Math.sin(lon),
      y: (n * (1 - e2) + height) * Math.sin(lat),
      z: (n + height) * Math.cos(lat) * Math.cos(lon) };
    const position = { x: endpoint.x + 40000, y: endpoint.y + 70000, z: endpoint.z + 180000 };
    const forward = { x: endpoint.x - position.x, y: endpoint.y - position.y, z: endpoint.z - position.z };
    const distance = Math.hypot(forward.x, forward.y, forward.z);
    const actual = world.surfaceViewInterest(position, forward, earth, () => distance);
    assert.equal(actual.target, 'surface');
    near(actual.lat, 42); near(actual.lon, 13); near(actual.distance, distance);
  }
});

test('terrain queries run below datum and accept zero-distance surface contact', () => {
  const position = { x: 0, y: 0, z: body.radius - 100 };
  for (const distance of [400, 0]) {
    let calls = 0;
    const actual = world.surfaceViewInterest(position, { x: 0, y: 0, z: -7 }, body, (origin, direction) => {
      calls++;
      assert.equal(origin.z, body.radius - 100);
      assert.equal(direction.z, -1);
      return distance;
    });
    assert.equal(calls, 1, 'below-datum earlyout must not bypass terrain');
    assert.equal(actual.target, 'surface');
    near(actual.distance, distance); near(actual.lat, 0); near(actual.lon, 0);
  }
});

test('certified terrain misses suppress analytic interest and footprint hits', () => {
  const position = { x: 0, y: 0, z: body.radius + 10000 };
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const actual = world.surfaceViewInterest(position, basis.forward, body, () => null);
  assert.equal(actual.target, 'camera');
  near(actual.distance, 10000); near(actual.lat, 0); near(actual.lon, 0);
  assert.equal(world.surfaceViewFootprint(position, basis, body,
    { fovDegrees: 80, aspect: 1.5, surfaceRayQuery: () => null }), null);
  assert.ok(world.surfaceViewFootprint(position, basis, body,
    { fovDegrees: 80, aspect: 1.5,
      surfaceRayQuery: (origin, ray) => ray.x > 0 && ray.y > 0 ? null : shellDistance(origin, ray, body.radius + 1000) }));
});

test('undefined terrain result preserves the default analytic fallback', () => {
  for (const height of [10000, -100]) {
    const position = { x: 0, y: 0, z: body.radius + height };
    const forward = { x: 0.2, y: 0.1, z: -1 };
    let calls = 0;
    const expected = world.surfaceViewInterest(position, forward, body);
    const actual = world.surfaceViewInterest(position, forward, body, () => { calls++; return undefined; });
    assert.equal(calls, 1);
    assert.deepEqual(actual, expected);
  }
  const position = { x: 0, y: 0, z: body.radius + 10000 };
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const options = { fovDegrees: 80, aspect: 1.5 };
  assert.deepEqual(world.surfaceViewFootprint(position, basis, body, { ...options, surfaceRayQuery: () => undefined }),
    world.surfaceViewFootprint(position, basis, body, options));
});

test('terrain callback preserves f64 body-local coordinates at 1e12 centers', () => {
  const translated = { ...body, center: { x: 1e12, y: -1e12, z: 1e12 } };
  const local = { x: 12345.125, y: -4567.25, z: body.radius + 50000.5 };
  const position = {};
  for (const axis of ['x', 'y', 'z']) position[axis] = translated.center[axis] + local[axis];
  const forward = { x: 0.3, y: 0.2, z: -1 };
  let calls = 0;
  const actual = world.surfaceViewInterest(position, forward, translated, (origin, ray) => {
    calls++;
    for (const axis of ['x', 'y', 'z']) assert.equal(origin[axis], local[axis]);
    return shellDistance(origin, ray, body.radius + 4000);
  });
  const length = Math.hypot(forward.x, forward.y, forward.z);
  const direction = { x: forward.x / length, y: forward.y / length, z: forward.z / length };
  const distance = shellDistance(local, direction, body.radius + 4000);
  const expected = sphericalEndpoint(local, direction, distance);
  assert.equal(calls, 1); assert.equal(actual.target, 'surface');
  near(actual.distance, distance, 1e-7);
  near(actual.lat, expected.lat, 1e-12); near(actual.lon, expected.lon, 1e-12);
});

test('footprint propagates terrain queries to every normalized corner ray', () => {
  const position = { x: 0, y: 0, z: body.radius + 10000 };
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const fovDegrees = 80, aspect = 1.5, radius = body.radius + 6000;
  const rays = [];
  const bounds = world.surfaceViewFootprint(position, basis, body, { fovDegrees, aspect,
    surfaceRayQuery: (origin, ray) => {
      for (const axis of ['x', 'y', 'z']) assert.equal(origin[axis], position[axis]);
      near(Math.hypot(ray.x, ray.y, ray.z), 1, 1e-15);
      rays.push({ ...ray });
      return shellDistance(origin, ray, radius);
    } });
  assert.ok(bounds);
  const scale = .5 * Math.tan(fovDegrees * Math.PI / 360);
  const points = [];
  for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) {
    const length = Math.hypot(x * aspect * scale, y * scale, -1);
    const ray = { x: x * aspect * scale / length, y: y * scale / length, z: -1 / length };
    assert.ok(rays.some(actual => ['x', 'y', 'z'].every(axis => Math.abs(actual[axis] - ray[axis]) < 1e-14)),
      `missing terrain query for footprint ray ${x},${y}`);
    points.push(sphericalEndpoint(position, ray, shellDistance(position, ray, radius)));
  }
  near(bounds.latMin, Math.min(...points.map(point => point.lat)), 1e-10);
  near(bounds.latMax, Math.max(...points.map(point => point.lat)), 1e-10);
  near(bounds.lonMin, Math.min(...points.map(point => point.lon)), 1e-10);
  near(bounds.lonMax, Math.max(...points.map(point => point.lon)), 1e-10);
});

test('invalid terrain callback types and return values are explicitly rejected', () => {
  const position = { x: 0, y: 0, z: body.radius + 10000 };
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const invalidQueries = [null, false, 1, 'query', {}, [],
    ...[NaN, -1, Infinity, -Infinity, '100', false, {}].map(value => () => value)];
  for (const surfaceRayQuery of invalidQueries) {
    assert.throws(() => world.surfaceViewInterest(position, basis.forward, body, surfaceRayQuery));
    assert.throws(() => world.surfaceViewFootprint(position, basis, body,
      { fovDegrees: 80, aspect: 1.5, surfaceRayQuery }));
  }
});

test('mixed skyline retains real lower-frustum terrain even when the centre misses', () => {
  for (const tilt of [0, -.05]) {
    const position = { x: 0, y: 0, z: body.radius + 30 };
    const basis = { forward: { x: 0, y: 1, z: tilt }, right: { x: 1, y: 0, z: 0 },
      up: { x: 0, y: -tilt, z: 1 } };
    const points = [];
    let calls = 0, misses = 0;
    const bounds = world.surfaceViewFootprint(position, basis, body, { fovDegrees: 80, aspect: 1.5,
      surfaceRayQuery: (origin, ray) => {
        calls++;
        const distance = shellDistance(origin, ray, body.radius);
        if (distance === null) misses++;
        else points.push({ ...sphericalEndpoint(origin, ray, distance), distance });
        return distance;
      } });
    assert.equal(calls, 15); assert.ok(misses > 0); assert.ok(bounds);
    const nearest = Math.min(...points.map(p => p.distance));
    const selected = points.filter(p => p.distance <= Math.min(20000, nearest * 4));
    for (const [key, axis, extremum] of [['latMin', 'lat', Math.min], ['latMax', 'lat', Math.max],
      ['lonMin', 'lon', Math.min], ['lonMax', 'lon', Math.max]]) {
      near(bounds[key], extremum(...selected.map(p => p[axis])), 1e-10);
    }
  }
});

test('far horizon cannot inflate foreground IO; all distant, sky and line-only hits return null', () => {
  const position = { x: 0, y: 0, z: body.radius + 100 };
  const basis = { forward: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 } };
  const options = { fovDegrees: 80, aspect: 1.5 };
  const query = (origin, ray) => ray.z < 0 ? shellDistance(origin, ray, body.radius) : 19999;
  const bounds = world.surfaceViewFootprint(position, basis, body, { ...options, surfaceRayQuery: query });
  assert.ok(bounds); assert.ok(bounds.latMax < .01, '19km horizon samples must not dominate near ground');
  for (const surfaceRayQuery of [() => null, () => 20000.001,
    (origin, ray) => ray.z < -.3 ? shellDistance(origin, ray, body.radius) : null]) {
    assert.equal(world.surfaceViewFootprint(position, basis, body, { ...options, surfaceRayQuery }), null);
  }
  const nadir = { ...basis, forward: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 } };
  assert.ok(world.surfaceViewFootprint(position, nadir, body, { ...options, surfaceRayQuery: () => 20000 }));
  assert.equal(world.surfaceViewFootprint(position, { ...nadir, forward: { x: 0, y: 0, z: 1 } }, body, options), null);
});

test('near footprint unwraps dateline locally and refuses polar/global or zero-area bounds', () => {
  for (const lon of [179.999, -179.999]) {
    const frame = world.geographicFrame({ lat: 10, lon, height: 1000 }, body);
    const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, right: frame.east, up: frame.north };
    const bounds = world.surfaceViewFootprint(frame.origin, basis, body, { fovDegrees: 80, aspect: 1.5 });
    assert.ok(bounds); assert.ok(bounds.lonMax - bounds.lonMin < .1);
    assert.ok(bounds.lonMin < lon && bounds.lonMax > lon);
  }
  for (const lat of [-90, 90]) {
    const frame = world.geographicFrame({ lat, lon: 0, height: 1000 }, body);
    const basis = { forward: { x: -frame.up.x, y: -frame.up.y, z: -frame.up.z }, right: frame.east, up: frame.north };
    assert.equal(world.surfaceViewFootprint(frame.origin, basis, body, { fovDegrees: 80, aspect: 1.5 }), null);
  }
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const position = { x: 0, y: 0, z: body.radius };
  assert.equal(world.surfaceViewFootprint(position, basis, body,
    { fovDegrees: 80, aspect: 1.5, surfaceRayQuery: () => 0 }), null);
});

test('malformed projection and basis fail strictly even with all-sky terrain queries', () => {
  const position = { x: 0, y: 0, z: body.radius + 10 };
  const basis = { forward: { x: 0, y: 0, z: -1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const options = { fovDegrees: 80, aspect: 1.5, surfaceRayQuery: () => null };
  for (const value of [NaN, Infinity, 0, -1, '80', 179]) {
    assert.throws(() => world.surfaceViewFootprint(position, basis, body, { ...options, fovDegrees: value }));
  }
  for (const aspect of [NaN, Infinity, 0, -1, '1']) {
    assert.throws(() => world.surfaceViewFootprint(position, basis, body, { ...options, aspect }));
  }
  for (const up of [{ x: NaN, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }, basis.right]) {
    assert.throws(() => world.surfaceViewFootprint(position, { ...basis, up }, body, options), /basis/);
  }
});

test('detail interest exposes the nearest real foreground hit despite a distant centre', () => {
  const position = { x: 0, y: 0, z: body.radius + 1000 };
  const basis = { forward: { x: 0, y: 1, z: -.04 }, right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: .04, z: 1 } };
  const options = { fovDegrees: 80, aspect: 1.5 };
  const length = Math.hypot(basis.forward.y, basis.forward.z);
  const centreDistance = shellDistance(position,
    { x: 0, y: basis.forward.y / length, z: basis.forward.z / length }, body.radius);
  assert.ok(centreDistance > 20000, `actual centre range: ${centreDistance}`);

  const points = [];
  let calls = 0;
  const surfaceRayQuery = (origin, ray) => {
    calls++;
    const distance = shellDistance(origin, ray, body.radius);
    if (distance !== null) points.push({ ...sphericalEndpoint(origin, ray, distance), distance });
    return distance;
  };
  const detail = world.surfaceViewDetailInterest(position, basis, body, { ...options, surfaceRayQuery });
  assert.equal(calls, 15);
  assert.ok(detail);
  assert.deepEqual(Object.keys(detail).sort(), ['bounds', 'interest']);
  assert.deepEqual(Object.keys(detail.interest).sort(), ['distance', 'lat', 'lon', 'target']);
  const nearest = points.reduce((a, b) => a.distance <= b.distance ? a : b);
  assert.ok(nearest.distance < 20000);
  assert.equal(detail.interest.target, 'surface');
  for (const key of ['lat', 'lon', 'distance']) near(detail.interest[key], nearest[key], 1e-10);
  assert.ok(detail.interest.lat > 0, 'reference is real visible ground, not the camera subpoint');
  const selected = points.filter(p => p.distance <= Math.min(20000, nearest.distance * 4));
  for (const [key, axis, extremum] of [['latMin', 'lat', Math.min], ['latMax', 'lat', Math.max],
    ['lonMin', 'lon', Math.min], ['lonMax', 'lon', Math.max]]) {
    near(detail.bounds[key], extremum(...selected.map(p => p[axis])), 1e-10);
  }
  calls = 0;
  const legacy = world.surfaceViewFootprint(position, basis, body, { ...options, surfaceRayQuery });
  assert.equal(calls, 15, 'legacy wrapper adds no queries');
  assert.deepEqual(legacy, detail.bounds, 'legacy returns identical geographic bounds');
  const analytic = world.surfaceViewDetailInterest(position, basis, body, options);
  for (const key of Object.keys(detail.bounds)) near(analytic.bounds[key], detail.bounds[key], 1e-10);
  for (const key of ['lat', 'lon', 'distance']) near(analytic.interest[key], detail.interest[key], 1e-6);
  for (const query of [() => null, () => 30000]) {
    calls = 0;
    const skyOptions = { ...options, surfaceRayQuery: (...args) => { calls++; return query(...args); } };
    assert.equal(world.surfaceViewDetailInterest(position, basis, body, skyOptions), null);
    assert.equal(calls, 15);
    calls = 0;
    assert.equal(world.surfaceViewFootprint(position, basis, body, skyOptions), null);
    assert.equal(calls, 15);
  }
});
