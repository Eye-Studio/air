import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const scope = vm.createContext({ window: {} });
for (const file of ['world', 'bodies']) vm.runInContext(
  readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
const { EngineBodies: bodies, EngineWorld: world } = scope.window;
test('authored world spawn is copied and normalized without changing body frames', () => {
  const original = bodies.createDefaultWorld();
  const spawn = { latDeg: 46.5, lonDeg: 369.5 };
  const created = bodies.createDefaultWorld({ spawn });
  assert.equal(created.primaryContext.spawn.latDeg, 46.5);
  assert.equal(created.primaryContext.spawn.lonDeg, 9.5);
  spawn.latDeg = -30;
  assert.equal(created.primaryContext.spawn.latDeg, 46.5);
  assert.equal(original.primaryContext.spawn.latDeg, 23);
  assert.deepEqual(created.primaryContext.center, original.primaryContext.center);
  assert.equal(created.primaryContext.radius, original.primaryContext.radius);
  const frame = world.geographicFrame({ lat: created.primaryContext.spawn.latDeg,
    lon: created.primaryContext.spawn.lonDeg, height: 0 }, created.primaryContext);
  const geo = world.worldToGeodetic(frame.origin, created.primaryContext);
  assert.ok(Math.abs(geo.lat - 46.5) < 1e-10);
  assert.ok(Math.abs(geo.lon - 9.5) < 1e-10);
});
test('world spawn rejects unknown numeric coordinates and keeps poles valid', () => {
  for (const spawn of [false, {}, { latDeg: '23', lonDeg: 0 }, { latDeg: 91, lonDeg: 0 },
    { latDeg: NaN, lonDeg: 0 }, { latDeg: 0, lonDeg: Infinity }]) {
    assert.throws(() => bodies.createDefaultWorld({ spawn }), /World spawn/);
  }
  assert.equal(bodies.createDefaultWorld({ spawn: { latDeg: 90, lonDeg: 540 } })
    .primaryContext.spawn.lonDeg, -180);
});
