import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const policyStart = app.indexOf('function shouldPresentSceneSphere(');
const policyEnd = app.indexOf('\nfunction createSceneScope()', policyStart);
assert.ok(policyStart > 0 && policyEnd > policyStart);
const shouldPresentSceneSphere = vm.runInNewContext(
  `${app.slice(policyStart, policyEnd)}\nshouldPresentSceneSphere;`,
  { undefined },
);

const scope = vm.createContext({
  window: {
    EngineRing: {
      createOrbitalRing: () => ({ collisionMode: 'solid', rotation: 0 }),
      placeSphereInside: () => {},
    },
  },
  Math,
});
for (const file of ['world', 'scene']) {
  vm.runInContext(readFileSync(new URL(`../engine/${file}.js`, import.meta.url), 'utf8'), scope);
}
const { EngineScene, EngineWorld } = scope.window;
const body = { center: { x: 0, y: 0, z: 0 }, radius: 6_371_000 };
const base = {
  bodyCenter: body.center,
  bodyRadius: body.radius,
  normalize3: EngineWorld.normalize3,
  spawnLatDeg: 23,
  spawnLonDeg: 0,
  playerIndex: 0,
  playerCollisionRadius: 0.36,
  playerGroundOffset: 0.89,
  sceneSeed: 0x414952,
};

test('rocket pad factory omits Earth house, prop spheres and orbital ring', () => {
  const pad = EngineScene.createRocketPadScene({ ...base, sceneMode: 'earth', maxSpheres: 1 });
  assert.equal(pad.contentProfile, EngineScene.SCENE_CONTENT_PROFILE.ROCKET_PAD);
  assert.equal(pad.sceneMode, 'earth');
  assert.equal(pad.orbitalRing, null);
  assert.equal(pad.spheres.length, 1);
  assert.equal(pad.playerSphere, pad.spheres[0]);
  assert.equal(pad.playerSphere.lifecycleSentinel, true);
  assert.equal(pad.sceneObjects.length, 0);
  assert.ok(typeof pad.localSurfacePoint === 'function');
  assert.throws(
    () => EngineScene.createRocketPadScene({ ...base, sceneMode: 'orbit', maxSpheres: 1 }),
    /sceneMode earth/
  );
});

test('createDefaultScene routes rocket-pad content profile without Earth authorship', () => {
  const routed = EngineScene.createDefaultScene({
    ...base,
    contentProfile: EngineScene.SCENE_CONTENT_PROFILE.ROCKET_PAD,
    sceneMode: 'earth',
    maxSpheres: 8,
    spawnMode: 'surface',
  });
  assert.equal(routed.contentProfile, EngineScene.SCENE_CONTENT_PROFILE.ROCKET_PAD);
  assert.equal(routed.spheres.length, 1);
  assert.equal(routed.orbitalRing, null);
  assert.equal(routed.sceneObjects.length, 0);
});

test('ordinary Earth and orbit keep house, prop spheres and ring factory', () => {
  const earth = EngineScene.createDefaultScene({
    ...base,
    sceneMode: 'earth',
    spawnMode: 'surface',
    maxSpheres: 8,
  });
  assert.equal(earth.contentProfile, undefined);
  assert.ok(earth.sceneObjects.some(box => box.name === 'house.roof'));
  assert.equal(earth.spheres.length, 8);
  assert.ok(earth.orbitalRing);
  const orbit = EngineScene.createDefaultScene({
    ...base,
    sceneMode: 'orbit',
    spawnMode: 'ring',
    maxSpheres: 8,
  });
  assert.ok(orbit.orbitalRing);
  assert.equal(orbit.orbitalRing.collisionMode, 'interior');
  assert.equal(orbit.sceneObjects.length, 0);
});

test('browser rocket mission admits pad profile and forbids orbital ring fallback', () => {
  assert.match(
    app,
    /rocketMission\s*\?\s*window\.EngineScene\.createDefaultScene\(\{[\s\S]*contentProfile:\s*window\.EngineScene\.SCENE_CONTENT_PROFILE\.ROCKET_PAD/
  );
  assert.match(
    app,
    /built\.contentProfile === window\.EngineScene\.SCENE_CONTENT_PROFILE\.ROCKET_PAD[\s\S]*built\.orbitalRing \?\? null/
  );
  assert.doesNotMatch(app, /rocketMission[\s\S]{0,400}createOrbitalRing/);
});

test('shouldPresentSceneSphere hides lifecycle sentinel independent of hidePlayerSphere', () => {
  const sentinel = { lifecycleSentinel: true, radius: 0.36 };
  const prop = { radius: 1 };
  assert.equal(shouldPresentSceneSphere(sentinel, 0, 0, false), false);
  assert.equal(shouldPresentSceneSphere(sentinel, 0, 0, true), false);
  assert.equal(shouldPresentSceneSphere(prop, 0, 0, true), false);
  assert.equal(shouldPresentSceneSphere(prop, 0, 0, false), true);
  assert.equal(shouldPresentSceneSphere(prop, 1, 0, true), true);
});

test('host wires shouldPresentSceneSphere for occlusion, GPU and autofocus', () => {
  assert.match(app, /function shouldPresentSceneSphere\(/);
  const predicateCalls = app.match(
    /if \(!shouldPresentSceneSphere\(s, i, PLAYER_INDEX, hidePlayerSphere\)\) continue;/g
  );
  assert.equal(predicateCalls?.length, 2, 'ray occlusion and GPU sphere upload');
  const autofocusStart = app.indexOf('// ==== автофокус из viewCamPos ====');
  assert.ok(autofocusStart > 0);
  assert.match(
    app.slice(autofocusStart, autofocusStart + 1200),
    /presentSceneSphere\(s, i, PLAYER_INDEX, hidePlayerSphere\)/
  );
  const occlusionStart = app.indexOf('function raySceneOcclusionDistance(');
  assert.ok(occlusionStart > 0);
  assert.match(
    app.slice(occlusionStart, occlusionStart + 1400),
    /shouldPresentSceneSphere\(s, i, PLAYER_INDEX, hidePlayerSphere\)/
  );
});