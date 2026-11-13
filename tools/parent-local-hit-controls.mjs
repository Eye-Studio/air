import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const CONSTRUCTION_VERSION = 'slanted-local-height-v2';
const unit = v => {
  const length = Math.hypot(...v);
  assert.ok(v.every(Number.isFinite) && length > 1e-12);
  return v.map(x => x / length);
};

/** CPU construction only. Labels describe intended domains, not verified hits.
 * GPU endpoint signs, point-support crossing and completed reference roots must
 * be checked separately. No packet, uniform, captured ray or cap is modified.
 */
export function appendParentLocalHitControls(fixture, uniforms, field) {
  for (const [bytes, length, hash] of [
    [uniforms, 496, '9c37779fa57f2e4accc34b7bd4fc84cad22dc3bea5375c85d88f7c7c0e49d054'],
    [field, 12886552, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945'],
  ]) {
    assert.ok(Buffer.isBuffer(bytes)); assert.equal(bytes.length, length);
    assert.equal(sha(bytes), hash, 'complete hit-control input pin');
  }
  assert.ok(Buffer.isBuffer(fixture?.input) && Array.isArray(fixture.cases));
  assert.equal(fixture.cases.length, 273); assert.equal(fixture.input.length, 273 * 48);
  assert.equal(sha(fixture.input), 'b3c234a99d308ed6bff81559f1ac4be4d10c91f205a02b7ff8762cf60c9874d5', 'captured request prefix pin');
  const ids = new Set();
  fixture.cases.forEach((c, i) => {
    assert.ok(Array.isArray(c.origin) && c.origin.length === 3 && Array.isArray(c.direction) && c.direction.length === 3);
    assert.deepEqual([...c.origin, c.minT, ...c.direction, c.maxT],
      Array.from({ length: 8 }, (_, k) => fixture.input.readFloatLE(i * 48 + k * 4)));
    assert.deepEqual([c.recordIndex, ...c.pixel, c.ordinal],
      Array.from({ length: 4 }, (_, k) => fixture.input.readUInt32LE(i * 48 + 32 + k * 4)));
    assert.ok(!ids.has(c.recordIndex)); ids.add(c.recordIndex);
  });
  const f = i => field.readFloatLE(i * 4);
  const vec = offset => [0, 4, 8].map(k => uniforms.readFloatLE(offset + k));
  const camera = vec(16), center = vec(224), up = unit(camera.map((v, i) => v - center[i]));
  const radius = uniforms.readFloatLE(356), cameraHeight = uniforms.readFloatLE(236);
  assert.ok(radius >= 1e5 && radius <= 1e8 && Number.isFinite(cameraHeight));
  const high = f(5) + 500, low = f(4) - 500;
  assert.ok(Number.isFinite(high) && Number.isFinite(low) && high > low && radius + low > 0);
  const virtualOrigin = camera.map((v, i) => v - up[i] * (radius + cameraHeight));
  const position = (direction, altitude) => virtualOrigin.map((v, i) => Math.fround(v + (radius + altitude) * direction[i]));
  const geo = (east, north) => {
    const lon = (f(11) * 5 - 180 + east) * Math.PI / 180;
    const lat = (90 - f(12) * 5 - north) * Math.PI / 180;
    return [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  };
  const actor = f(15), frame = Array.from({ length: 32 }, (_, i) => f(actor + 4 + i));
  const pointDirection = (gx, gy) => {
    const phi = Math.atan2(frame[20], frame[21]);
    const lat = phi + (gy - frame[17]) / frame[19], lon = (gx - frame[16]) / frame[18];
    const local = [Math.cos(lat) * Math.sin(lon),
      Math.cos(phi) * Math.sin(lat) - Math.sin(phi) * Math.cos(lat) * Math.cos(lon),
      Math.sin(phi) * Math.sin(lat) + Math.cos(phi) * Math.cos(lat) * Math.cos(lon) - 1];
    const surface = [0, 1, 2].map(i => frame[i] + frame[3]
      * (frame[4 + i] * local[0] + frame[8 + i] * local[1] + frame[12 + i] * local[2]));
    return unit(surface.map((v, i) => v - virtualOrigin[i]));
  };
  // F64 interpolation is only an altitude construction hint, not canonical GPU
  // sampling or a sign certificate. All heights come from the pinned packet.
  const gridHint = (offset, width, height, x, y, periodic = false) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const at = (cx, cy) => f(offset + Math.max(0, Math.min(height - 1, cy)) * width
      + (periodic ? ((cx % width) + width) % width : Math.max(0, Math.min(width - 1, cx))));
    const a = at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx;
    const b = at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx;
    return a * (1 - fy) + b * fy;
  };
  const parentHint = direction => {
    const latitude = Math.asin(direction[1]) * 180 / Math.PI;
    const longitude = Math.atan2(direction[0], direction[2]) * 180 / Math.PI;
    const lonN = ((longitude + 180) % 360 + 360) % 360;
    const y = (90 - latitude) / 180 * f(3) - .5;
    assert.ok(y >= 0 && y <= f(3) - 1, 'Construction hint excludes poles');
    const coarse = gridHint(16, f(2), f(3), lonN / 360 * f(2) - .5, y, true);
    const east = ((longitude + 180 - f(11) * 5) % 360 + 360) % 360;
    const north = 90 - f(12) * 5 - latitude;
    if (!f(9) || east <= 0 || east >= 10 || north <= 0 || north >= 10) return coarse;
    const axis = p => { const t = Math.max(0, Math.min(1, Math.min(p, 10 - p) / .5)); return t * t * (3 - 2 * t); };
    const fine = gridHint(f(9), 602, 602, east * 60 + .5, north * 60 + .5);
    return coarse + (fine - coarse) * axis(east) * axis(north);
  };
  const controls = [];
  function add(role, suffix, startDirection, endDirection, target, altitudes = [high, low]) {
    const [startAltitude, endAltitude] = altitudes;
    assert.ok(Number.isFinite(startAltitude) && Number.isFinite(endAltitude) && startAltitude > endAltitude);
    const origin = position(startDirection, startAltitude), endpoint = position(endDirection, endAltitude);
    const delta = endpoint.map((v, i) => v - origin[i]), length = Math.hypot(...delta);
    const direction = unit(delta).map(Math.fround);
    const inwardComponent = -direction.reduce((s, v, i) => s + v * startDirection[i], 0);
    assert.ok(inwardComponent > 0, 'Control must have a downward component');
    const minT = Math.fround(.01), maxT = Math.fround(length);
    assert.ok(Number.isFinite(maxT) && maxT > minT && maxT <= 1e7);
    const recordIndex = 0xffff0000 + controls.length;
    assert.ok(!ids.has(recordIndex)); ids.add(recordIndex);
    controls.push({ name: `constructed-v2-${role}-${suffix}`, controlRole: role,
      constructedControl: true, captured: false, recordIndex, pixel: [0xffffffff, 0xfffffffe],
      ordinal: controls.length, origin, direction, minT, maxT,
      construction: { version: CONSTRUCTION_VERSION,
        method: role === 'point-support-entry' ? 'low-altitude slanted actor-support crossing' : 'slanted inward fine-tile target',
        ...target, highAltitude: startAltitude, lowAltitude: endAltitude, inwardComponent,
        gpuBracketRequired: true, endpointSignsCertified: false } });
  }
  for (const [suffix, east, north] of [['west', 4.75, 4.75], ['east', 5.25, 5.25]]) {
    add('fine-interior', suffix, geo(east, north), geo(east, north + .03),
      { eastDegrees: east, northDegrees: north, endNorthDegrees: north + .03 });
  }
  for (const [suffix, east] of [['west', .25], ['east', 9.75]]) {
    add('fine-blend', suffix, geo(east, 5), geo(east, 5.03),
      { eastDegrees: east, northDegrees: 5, endNorthDegrees: 5.03 });
  }
  const last = frame[7] - 1, gy = (frame[11] - 1) / 2, inside = frame[15] + 96;
  assert.ok(inside < last / 2);
  for (const [suffix, from, to] of [['west', -8, inside], ['east', last + 8, last - inside]]) {
    const startDirection = pointDirection(from, gy), endDirection = pointDirection(to, gy);
    const startHeightHint = parentHint(startDirection);
    const endHeightHint = gridHint(f(actor + 2), frame[7], frame[11], to, gy);
    const altitudes = [Math.max(startHeightHint, endHeightHint) + 20, Math.min(startHeightHint, endHeightHint) - 20];
    add('point-support-entry', suffix, startDirection, endDirection,
      { intendedStartGrid: [from, gy], intendedEndGrid: [to, gy],
        startHeightHint, endHeightHint, heightHintMargin: 20, heightHintCertified: false }, altitudes);
  }
  const rows = Buffer.alloc(controls.length * 48);
  controls.forEach((c, i) => {
    [...c.origin, c.minT, ...c.direction, c.maxT].forEach((v, k) => rows.writeFloatLE(v, i * 48 + k * 4));
    [c.recordIndex, ...c.pixel, c.ordinal].forEach((v, k) => rows.writeUInt32LE(v, i * 48 + 32 + k * 4));
  });
  return { ...fixture, input: Buffer.concat([fixture.input, rows]),
    cases: [...structuredClone(fixture.cases), ...controls], originalCount: 273, controlCount: controls.length,
    controlConstructionVersion: CONSTRUCTION_VERSION,
    originalScope: fixture.scope,
    scope: '273 captured requests preserved plus six constructed hit candidates; GPU signs/support and completed scalar-reference hits mandatory; no CPU root or performance acceptance' };
}
