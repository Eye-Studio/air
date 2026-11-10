import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRocketPadProfileFixture} from '../tools/helpers/rocket-pad-profile-fixture.mjs';
import {ROCKET_SITE, createRocketMissionSpec} from '../engine/game/rocket-mission-spec.mjs';

test('pad fixture uses authored Rocket camera, real surface factory and light capability without pretending to include rigid costs', async () => {
  const f = await buildRocketPadProfileFixture();
  const m = f.metadata, v = p => [p.x,p.y,p.z];
  assert.deepEqual(m.cameraWorld, v(f.scene.localSurfacePoint(...ROCKET_SITE.camera)));
  assert.deepEqual(m.targetWorld, v(f.scene.localSurfacePoint(...ROCKET_SITE.vehicle)));
  assert.deepEqual(m.rocketSite, {camera:[...ROCKET_SITE.camera],vehicle:[...ROCKET_SITE.vehicle]});
  const mission = createRocketMissionSpec({body:f.scene.body,
    anchor:f.scene.localSurfacePoint(...ROCKET_SITE.vehicle),right:{x:1,y:0,z:0},up:{x:0,y:1,z:0}});
  assert.equal(f.frame[7], mission.camera.fov); assert.equal(m.fov,mission.camera.fov);
  assert.ok(f.frame.every(Number.isFinite)); assert.equal(m.params.lineLighting,true);
  assert.equal(f.frame[90],0, 'Idle light count is zero even though source capability is enabled');
  for (const basis of Object.values(m.basis)) assert.ok(Math.abs(Math.hypot(...basis)-1)<1e-12);
  assert.ok(m.cameraHeight>0); assert.match(m.scope,/no rocket rigid mesh/);
});
