import { buildIndirectPrimaryFrameFixture } from './indirect-primary-frame-fixture.mjs';
import { ROCKET_SITE, createRocketMissionSpec } from '../../engine/game/rocket-mission-spec.mjs';

const vec = p => [p.x, p.y, p.z];
const xyz = p => ({ x: p[0], y: p[1], z: p[2] });
const sub = (a, b) => a.map((v, i) => v - b[i]);
const unit = v => { const n = Math.hypot(...v); if (!(n > 0)) throw Error('Nonzero pad basis'); return v.map(x => x / n); };
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

/** Shared authored Rocket camera over real terrain. Rigid/plume costs are excluded. */
export async function buildRocketPadProfileFixture({ pointFetch } = {}) {
  const f = await buildIndirectPrimaryFrameFixture({ width: 512, height: 320, pointFetch });
  const { scene } = f, m = scene.metadata;
  const cameraWorld = vec(scene.localSurfacePoint(...ROCKET_SITE.camera));
  const targetWorld = vec(scene.localSurfacePoint(...ROCKET_SITE.vehicle));
  const surfaceUp = unit(sub(targetWorld, m.bodyCenter));
  const eastDotUp = m.east.reduce((sum, value, i) => sum + value * surfaceUp[i], 0);
  const missionRight = unit(m.east.map((value, i) => value - eastDotUp * surfaceUp[i]));
  const mission = createRocketMissionSpec({ body: scene.body, anchor: xyz(targetWorld),
    right: xyz(missionRight), up: xyz(surfaceUp) });
  const forward = unit(sub(targetWorld, cameraWorld)), right = unit(cross(surfaceUp, forward));
  const up = unit(cross(forward, right));
  const frame = f.frame.slice(), camera = sub(cameraWorld, m.origin), target = sub(targetWorld, m.origin);
  const cameraHeight = Math.hypot(...sub(cameraWorld, m.bodyCenter)) - m.radius;
  frame.set(camera, 4); frame[7] = mission.camera.fov;
  frame[11] = Math.hypot(...sub(targetWorld, cameraWorld)); frame[59] = cameraHeight;
  frame.set(forward, 72); frame.set(right, 76); frame.set(up, 80);
  if (!frame.every(Number.isFinite)) throw Error('Finite pad frame required');
  return { ...f, frame, metadata: { ...f.metadata, cameraWorld, targetWorld, camera, target,
    cameraHeight, basis: { forward, right, up }, fov: mission.camera.fov, preset: 'rocket-pad-profile',
    params: { ...f.metadata.params, lineLighting: true },
    rocketSite: { camera: [...ROCKET_SITE.camera], vehicle: [...ROCKET_SITE.vehicle] },
    scope: 'Authored idle Rocket camera and finite-light capability over actual Earth data; no rocket rigid mesh, smoke, atlas, UI, presentation or ordinary FPS acceptance' } };
}
