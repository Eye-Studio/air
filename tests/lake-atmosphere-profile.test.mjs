import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLakeQaAtmosphereProfile } from '../env/browser/lake-qa.mjs';

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

for (const up of [{ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }]) {
  test(`atmosphere profiles use planet-local horizon with up=${JSON.stringify(up)}`, () => {
    const east = { x: 0, y: 0, z: 1 };
    const south = up.x ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const water = { baseLevel: 17, lakeRadius: 800,
      transform: { origin: { x: 6371000, y: -200, z: 300 }, east, south, up } };
    for (const [name, elevation] of [['day-horizon', 45], ['sunset-horizon', -1], ['night-horizon', -18]]) {
      const pose = createLakeQaAtmosphereProfile(water, name);
      close(dot(pose.sunDirection, pose.sunDirection), 1);
      close(dot(pose.sunDirection, up), Math.sin(elevation * Math.PI / 180));
      close(dot(sub(pose.aim, pose.eye), up), 0);
      close(dot(sub(pose.aim, pose.eye), south), water.lakeRadius);
      close(dot(sub(pose.eye, water.transform.origin), up), 19);
      assert.deepEqual(pose, createLakeQaAtmosphereProfile(water, name));
      assert.equal(pose.localSunElevationDegrees, elevation);
    }
  });
}

test('profile rejects unknown names and malformed authored frames', () => {
  assert.throws(() => createLakeQaAtmosphereProfile(null, 'night-horizon'), RangeError);
  assert.throws(() => createLakeQaAtmosphereProfile({}, 'other'), RangeError);
});

test('browser profiles are gated by local-only surface QA', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /atmosphereQAProfile = precisionQA && precisionQAView === 'lake-surface'/);
  assert.match(app, /\['day-horizon', 'sunset-horizon', 'night-horizon'\]\.includes\(requestedAtmosphereQA\)/);
  assert.match(app, /if \(pose\.sunDirection\)/);
});
