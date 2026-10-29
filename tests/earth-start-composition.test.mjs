import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
for (const name of ['world', 'scene', 'camera', 'player'])
  vm.runInNewContext(readFileSync(new URL(`../engine/${name}.js`, import.meta.url), 'utf8'), scope);
const { EngineWorld: world, EngineScene: scenes, EngineCamera: cameras, EnginePlayer: players } = scope.window;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} != ${b}`);

test('Earth starts outside the unchanged house with the real default follow rig', () => {
  for (const [lat, lon] of [[23, 0], [55.75, 37.62], [-33.8, 151.2]]) {
    const body = { center: { x: 0, y: 0, z: 0 }, radius: 6371000 };
    const scene = scenes.createDefaultScene({ maxSpheres: 8, playerIndex: 0,
      bodyCenter: body.center, bodyRadius: body.radius, normalize3: world.normalize3,
      spawnLatDeg: lat, spawnLonDeg: lon, sceneSeed: 0x414952 });
    const local = point => world.worldToENU(point, scene.startFrame);
    const house = scene.sceneObjects.filter(box => box.name.startsWith('house.'));
    const header = house.find(box => box.name === 'house.front.header');
    const roof = house.find(box => box.name === 'house.roof');
    near(local(header.center).east, 5.5); near(local(header.center).north, -3.5);
    near(local(roof.center).east, 5.5); near(local(roof.center).north, -6);
    const sphere = scene.playerSphere;
    sphere.pos = scene.localSurfacePoint(scenes.PLAYER_SPAWN_EAST, .36, scenes.PLAYER_SPAWN_NORTH);
    const getBodyUp = pos => world.getUpAt(pos, body.center);
    const camera = cameras.createCameraTools({ math: world, world: { getBodyUp, gravityBody: body } });
    const player = players.createPlayerController({ playerIndex: 0, playerSphere: sphere,
      spheres: scene.spheres, math: world, camera,
      world: { gravityBody: body, getBodyUp, surfaceContactGap: world.surfaceContactGap,
        placeAboveSurface: world.placeAboveSurface } });
    player.setCharacterLayer({ ready: true, getPhysicsProfile: () => ({ height: 1.76 }) });
    const up = getBodyUp(sphere.pos), rig = player.getThirdPersonRig(sphere.pos, up);
    const basis = camera.getBallCameraBasis(sphere.pos, 180, -5);
    const eye = {};
    for (const axis of ['x', 'y', 'z'])
      eye[axis] = sphere.pos[axis] - basis.forward[axis] * rig.distBack + up[axis] * rig.heightOffset;
    assert.ok(local(sphere.pos).north - local(header.center).north > 1.4);
    assert.ok(local(eye).north - local(header.center).north > 4);
    assert.ok(local(rig.cameraAnchor).north > local(header.center).north + 1.4);
    for (const box of house) {
      let distanceSquared = 0;
      const delta = { x: eye.x - box.center.x, y: eye.y - box.center.y, z: eye.z - box.center.z };
      for (const [axis, direction] of [['x', box.axisX], ['y', box.axisY], ['z', box.axisZ]]) {
        const gap = Math.max(0, Math.abs(world.dot3(delta, direction)) - box.half[axis]);
        distanceSquared += gap * gap;
      }
      assert.ok(distanceSquared > .18 ** 2, box.name + ' cannot contain the initial camera sphere');
    }
  }
});
