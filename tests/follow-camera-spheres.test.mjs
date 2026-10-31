import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const app = read('env/browser/app.js');
function harness(spheres, boxes = []) {
  const c = vm.createContext({ window: {}, Math });
  vm.runInContext(read('engine/world.js'), c);
  vm.runInContext(read('engine/collisions.js'), c);
  c.spheres = spheres; c.sceneObjects = boxes;
  vm.runInContext(`const PLAYER_INDEX=0, MAX_SPHERES=32, terrainPatch=null, cameraProbe=null;
    const gravityBody={center:{x:0,y:-1e8,z:0},radius:1};
    const intersectSphereJS=window.EngineWorld.intersectSphereJS;
    const intersectBoxJS=window.EngineCollisions.intersectBoxJS;
    function keepCameraAboveTerrain(){}
    ${app.slice(app.indexOf('function raySceneOcclusionDistance('), app.indexOf('function enforceMinDistanceFromPoint('))}
    ${app.slice(app.indexOf('function isFollowCameraBlocker('), app.indexOf('function keepCameraAboveTerrain('))}
    this.resolve=resolveFollowCameraPosition;`, c);
  return c.resolve;
}
const sphere = (x, y, z, radius) => ({ pos: { x, y, z }, radius });
const distance = (a, b) => Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z);

test('follow eye stops before nonplayer solid sphere, rather than entering it', () => {
  const prop = sphere(2.94, 1.192, -2, 1.192);
  const resolve = harness([sphere(5.5, 1, -2, .36), prop]);
  const anchor = { x: 5.5, y: 1.2, z: -2 }, desired = { x: 3.930, y: .677, z: -2 };
  assert.ok(distance(desired, prop.pos) < prop.radius, 'review witness starts inside the prop');
  const actual = resolve(anchor, desired);
  assert.ok(distance(actual, prop.pos) >= prop.radius + .18, 'camera radius is outside the prop');
  assert.ok(distance(actual, anchor) < distance(desired, anchor));
});

test('own player sphere is ignored and unobstructed desired pose is unchanged', () => {
  const resolve = harness([sphere(0, 0, 0, 2), sphere(8, 0, 0, 1)]);
  const desired = { x: 4, y: 0, z: 0 };
  const actual = resolve({ x: 0, y: 0, z: 0 }, desired);
  assert.deepEqual({ ...actual }, desired);
});

test('nearest prop controls pullback independently of sphere array order', () => {
  const player = sphere(0, 0, 0, .36), near = sphere(2, 0, 0, .5), far = sphere(4, 0, 0, 1);
  for (const props of [[near, far], [far, near]]) {
    const actual = harness([player, ...props])({ x:0,y:0,z:0 }, { x:6,y:0,z:0 });
    assert.ok(Math.abs(actual.x - (2-.5-.18-.18*1.35)) < 1e-12);
    assert.equal(actual.y, 0); assert.equal(actual.z, 0);
  }
});

test('an anchor inside a prop does not pull a clear desired eye back inside it', () => {
  const desired = { x:4,y:0,z:0 };
  const actual = harness([sphere(0,0,0,.36), sphere(0,0,0,1)])({ x:0,y:0,z:0 }, desired);
  assert.deepEqual({ ...actual }, desired);
});

test('a near entry is not discarded by the box self-hit threshold', () => {
  const prop = sphere(.7,0,0,.5);
  const actual = harness([sphere(0,0,0,.36),prop])({x:0,y:0,z:0},{x:1,y:0,z:0});
  assert.ok(distance(actual,prop.pos) >= prop.radius+.18-1e-12);
  assert.ok(actual.x < .2, 'the old five-centimetre filter would leave the eye inside the visible sphere');
});

test('browser slot31 blocks and slot32 outside the rendered capacity does not', () => {
  const spheres = Array.from({ length:33 }, () => sphere(0,100,0,.5));
  const anchor = { x:0,y:0,z:0 }, desired = { x:4,y:0,z:0 };
  spheres[32] = sphere(2,0,0,.5);
  assert.deepEqual({ ...harness(spheres)(anchor,desired) }, desired);
  spheres[31] = sphere(2,0,0,.5);
  assert.ok(harness(spheres)(anchor,desired).x < 2);
});

test('tangent inflation protects the near-plane radius and misses remain unchanged', () => {
  const player = sphere(0, 0, 0, .36);
  const anchor = { x:0,y:0,z:0 }, desired = { x:5,y:0,z:0 };
  const blocked = harness([player, sphere(2, .65, 0, .5)])(anchor, desired);
  assert.ok(blocked.x < 2, 'inflated radius catches a centre ray that misses the visible sphere');
  assert.deepEqual({ ...harness([player, sphere(2, .7, 0, .5)])(anchor, desired) }, desired);
});
