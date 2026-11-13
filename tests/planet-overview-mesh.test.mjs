import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { buildPlanetOverviewMesh as build } from '../engine/world/planet-overview-mesh.mjs';
const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const world = scope.window.EngineWorld;
const options = () => ({ world, radius: 6371000, sampleHeight: (lat, lon) => 100 + lat + lon / 10,
  longitudeSegments: 8, latitudeSegments: 4 });

test('topology has exact seams/poles, diagnostic ERP and outward nondegenerate triangles', () => {
  const { mesh: m, metadata: meta } = build(options());
  assert.ok(m.positions instanceof Float64Array && m.normals instanceof Float32Array
    && m.uvs instanceof Float32Array && m.indices instanceof Uint32Array);
  assert.equal(meta.vertexCount, 45); assert.equal(meta.triangleCount, 48); assert.equal(meta.sampleCount, 26);
  assert.equal(meta.queryMinDistanceMeters, 1); assert.equal(meta.farOnly, true);
  for (let y = 0; y <= 4; y++) {
    const a = y * 9, b = a + 8;
    assert.deepEqual(m.positions.slice(a * 3, a * 3 + 3), m.positions.slice(b * 3, b * 3 + 3));
    assert.equal(m.uvs[a * 2], 0); assert.equal(m.uvs[b * 2], 1);
    if (y === 0 || y === 4) for (let x = 0; x <= 8; x++) {
      assert.equal(m.positions[(a + x) * 3], 0); assert.equal(m.positions[(a + x) * 3 + 2], 0);
      assert.equal(m.positions[(a + x) * 3 + 1], m.positions[a * 3 + 1]);
    }
  }
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = Array.from(m.indices.slice(t, t + 3), i => Array.from(m.positions.slice(i * 3, i * 3 + 3)));
    const e = b.map((v, k) => v - a[k]), f = c.map((v, k) => v - a[k]);
    const cross = [e[1]*f[2]-e[2]*f[1], e[2]*f[0]-e[0]*f[2], e[0]*f[1]-e[1]*f[0]];
    assert.ok(cross.reduce((s, v, k) => s + v * a[k], 0) > 0);
  }
});

test('interior positions use passed world mapping, scaled units and radial normals', () => {
  const calls = [], o = options();
  o.world = { latLonToWorld(geo, body) { calls.push({ geo, body }); return world.latLonToWorld(geo, body); } };
  const { mesh, metadata } = build(o);
  assert.equal(calls.length, metadata.sampleCount);
  const { geo, body } = calls.find(c => c.geo.lat === 0 && c.geo.lon === 0);
  assert.deepEqual(body.center, { x: 0, y: 0, z: 0 });
  const p = world.latLonToWorld(geo, body), i = (2 * 9 + 4) * 3;
  assert.deepEqual(Array.from(mesh.positions.slice(i, i + 3)), [p.x / 1000, p.y / 1000, p.z / 1000]);
  assert.deepEqual(Array.from(mesh.normals.slice(i, i + 3)), [0, 0, 1]);
  assert.match(metadata.scope, /No continuous error/);
});

test('subdivision and numeric admission precedes sampling; invalid heights never become zero', () => {
  for (const change of [{ longitudeSegments: 2 }, { latitudeSegments: 1 }, { longitudeSegments: 128.5 },
    { longitudeSegments: 1024, latitudeSegments: 1024 }, { radius: 0 }, { radius: Infinity },
    { metersPerUnit: 0 }, { metersPerUnit: NaN }]) {
    let calls = 0;
    assert.throws(() => build({ ...options(), ...change, sampleHeight() { calls++; return 0; } }));
    assert.equal(calls, 0);
  }
  for (const height of [NaN, Infinity, -6371000, Promise.resolve(0)])
    assert.throws(() => build({ ...options(), sampleHeight: () => height }), /height/);
  assert.throws(() => build({ ...options(), world: { latLonToWorld: () => ({ x: NaN, y: 0, z: 0 }) } }), /mapping/);
  assert.equal(build({ ...options(), longitudeSegments: 3, latitudeSegments: 2 }).metadata.triangleCount, 6);
});
