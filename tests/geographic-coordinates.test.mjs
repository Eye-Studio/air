import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {} });
for (const file of ['world', 'google-provider']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), context);
}
const geo = context.window.EngineWorld;
const sphere = { center: { x: 1200000, y: -6371000, z: -2000000 }, radius: 6371000 };
const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test('body-fixed axes match existing scene latitude/longitude conventions', () => {
  const body = { center: { x: 0, y: 0, z: 0 }, radius: 10 };
  for (const [lat, lon, axis] of [[0, 0, 'z'], [0, 90, 'x'], [90, 0, 'y']]) {
    const point = geo.latLonToWorld({ lat, lon, height: 2 }, body);
    near(point[axis], 12);
    for (const other of ['x', 'y', 'z'].filter(a => a !== axis)) near(point[other], 0);
  }
});

test('sphere and WGS84 round trips preserve height including poles and orbit', () => {
  for (const geodeticModel of ['sphere', 'wgs84']) {
    const body = { ...sphere, geodeticModel };
    for (const lat of [-90, -89.99999, -45, 0, 23, 55.75, 89.99999, 90]) {
      for (const lon of [-180, -122.4, 0, 90, 179.99]) {
        for (const height of [-400, 0, 0.001, 200000, 35786000]) {
          const out = geo.worldToGeodetic(geo.latLonToWorld({ lat, lon, height }, body), body);
          near(out.lat, lat, 1e-9);
          near(out.height, height, 1e-7);
          if (Math.abs(lat) < 89.999) near(geo.normalizeLongitude(out.lon - lon), 0, 1e-9);
        }
      }
    }
  }
});

test('WGS84 known equatorial and polar radii are not the spherical planet radius', () => {
  const body = { center: { x: 0, y: 0, z: 0 }, geodeticModel: 'wgs84' };
  near(geo.latLonToWorld({ lat: 0, lon: 0, height: 0 }, body).z, 6378137);
  near(geo.latLonToWorld({ lat: 90, lon: 0, height: 0 }, body).y, 6356752.314245179, 1e-6);
});

test('ENU subtraction retains millimetre details at astronomical translation', () => {
  const body = { ...sphere, center: { x: 149597870700, y: 0, z: 0 } };
  const frame = geo.geographicFrame({ lat: 40, lon: 30, height: 123 }, body);
  const offset = { east: 0.003, north: 0.005, up: 0.007 };
  const point = {};
  for (const axis of ['x', 'y', 'z']) {
    point[axis] = frame.origin[axis] + offset.east * frame.east[axis]
      + offset.north * frame.north[axis] + offset.up * frame.up[axis];
  }
  const out = geo.worldToENU(point, frame);
  for (const axis of ['east', 'north', 'up']) near(out[axis], offset[axis], 0.00003);
  near(geo.dot3(frame.east, frame.north), 0);
  near(geo.dot3(frame.up, frame.north), 0);
});

test('GPS fields and missing altitude are explicit; invalid inputs fail', () => {
  const gps = geo.gpsCoordinatesToGeodetic({ latitude: 55.75, longitude: 397.62, altitude: null });
  near(gps.lon, 37.62);
  assert.equal(gps.height, null);
  assert.throws(() => geo.latLonToWorld(gps, sphere), /height/);
  for (const bad of [{ lat: 91, lon: 0, height: 0 }, { lat: 0, lon: NaN, height: 0 },
    { lat: 0, lon: 0, height: Infinity }]) assert.throws(() => geo.latLonToWorld(bad, sphere));
  assert.throws(() => geo.worldToGeodetic(sphere.center, sphere));
  for (const zoom of [-1, 31, 2.5, NaN]) assert.throws(() => geo.latLonToTile(0, 0, zoom));
  assert.equal(geo.latLonToTile(0, 180, 4).x, 0);
  assert.equal(geo.latLonToTile(90, 0, 4).y, 0);
});

test('terrain probe uses the translated body center rather than world zero', async () => {
  const layer = { enabled: true, zoom: 5 };
  const provider = new context.window.EngineProviders.NextzenTerrainProviderLayer(layer);
  provider.loadTile = async () => ({ elevation: 12, image: {} });
  const point = geo.latLonToWorld({ lat: 23, lon: -10, height: 100 }, sphere);
  await provider.probe(point, 1234, sphere);
  near(layer.lastSample.lat, 23);
  near(layer.lastSample.lon, -10);
  assert.match(layer.status, /relief/);
});
