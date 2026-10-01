import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('orbital ring uses a 250 m tube at 200 km centerline altitude', () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../engine/ring.js', import.meta.url), 'utf8'), context);
  const ring = context.window.EngineRing.createOrbitalRing({
    center: { x: 0, y: 0, z: 0 }, radius: 6371000, mass: 5.9722e24,
  });
  assert.equal(ring.tubeRadius * 2, 250);
  assert.equal(ring.altitude, 200000);
  assert.equal(ring.majorRadius, 6571000);
});
