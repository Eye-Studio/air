import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const scope = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../env/browser/terrain-stream.js', import.meta.url), 'utf8'), scope);
const api = scope.window.EngineBrowserTerrainStream;
const axis = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }];
const sphere = x => ({ radius: 1, pos: { x, y: 0, z: 0 }, vel: { x: 1, y: 0, z: 0 } });
const box = x => ({ type: 'box', center: { x, y: 0, z: 0 }, half: { x: 1, y: 1, z: 1 },
  axisX: axis[0], axisY: axis[1], axisZ: axis[2] });

test('only physically resident source slots require terrain coverage', () => {
  const args = { spheres: [sphere(0), sphere(10000), sphere(4)],
    sceneObjects: [box(10000), box(8)],
    physicsInterest: { sphereIndices: [0, 2], objectIndices: [1] } };
  const points = api.requiredPoints(args);
  assert.equal(points.length, 24);
  assert.ok(points.every(p => p.x < 10));
  const footprints = api.requiredFootprints(args, { worldToLocal: p => p });
  assert.equal(footprints.length, 3);
  assert.ok(footprints.every(p => p.maxX < 10));
  assert.equal(api.requiredPoints({ ...args, physicsInterest: undefined }).length, 40);
});

test('terrain boundary protection never moves dormant sphere slots', () => {
  const spheres = [sphere(2), sphere(10000), sphere(4)];
  const before = spheres.map(s => ({ ...s.pos }));
  const dormant = JSON.stringify(spheres[1]);
  let calls = 0;
  const apis = { EngineTerrainLatticeResidency: { constrainMotion(_terrain, from) {
    calls++;
    return { fraction: 0, point: { ...from, x: from.x - 1 } };
  } } };
  const blocked = api.constrainMotion(apis, spheres, before,
    { frame: { up: axis[1] } }, { sphereIndices: [0, 2] });
  assert.equal(blocked, 2);
  assert.equal(calls, 2);
  assert.equal(JSON.stringify(spheres[1]), dormant);
  assert.equal(spheres[2].pos.x, 3);
});
