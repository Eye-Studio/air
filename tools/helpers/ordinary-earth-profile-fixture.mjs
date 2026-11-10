import { buildIndirectPrimaryFrameFixture } from './indirect-primary-frame-fixture.mjs';
import { createGeographicView } from '../../env/browser/geographic-view.mjs';
import { createEngineVmHost, loadEngineScripts } from '../../native/tools/earth-terrain-assets.mjs';

const QUERY = '?geoLat=22.99973&geoLon=0&geoHeight=370&geoPitch=-45';
const vec = p => [p.x, p.y, p.z];

/** CPU-only geographic preset over the existing real Earth fixture, not a game capture. */
export async function buildOrdinaryEarthProfileFixture({ preset = 'overview', pointFetch } = {}) {
  if (!['overview', 'close'].includes(preset)) throw new TypeError('Known Earth camera preset required');
  const f = await buildIndirectPrimaryFrameFixture({ width: 512, height: 320, pointFetch });
  const { context, window } = createEngineVmHost();
  loadEngineScripts(context, ['world.js']);
  const { bodyCenter, radius, origin } = f.scene.metadata;
  const body = { center: { x: bodyCenter[0], y: bodyCenter[1], z: bodyCenter[2] }, radius };
  const query = preset === 'overview' ? QUERY : '?' + new URLSearchParams({
    geoLat: String(23 - 10 / radius * 180 / Math.PI), geoLon: '0',
    geoHeight: String(f.scene.metadata.cameraHeight + 1.6), geoPitch: '-5',
  });
  const view = createGeographicView(query, window.EngineWorld, body);
  const cameraWorld = vec(view.eye);
  // Subtract the actual scene anchor in F64, never the rounded frame[60..62].
  const camera = cameraWorld.map((v, i) => v - origin[i]);
  const basis = { forward: vec(view.forward), right: vec(view.right), up: vec(view.up) };
  const cameraHeight = Math.hypot(...cameraWorld.map((v, i) => v - bodyCenter[i])) - radius;
  const frame = f.frame.slice();
  frame[0] = 512; frame[1] = 320;
  frame.set(camera, 4);
  frame[59] = cameraHeight;
  frame.set(basis.forward, 72); frame.set(basis.right, 76); frame.set(basis.up, 80);
  const targetWorld = cameraWorld.map((v, i) => v + basis.forward[i] * frame[11]);
  const target = targetWorld.map((v, i) => v - origin[i]);
  const metadata = { ...f.metadata,
    width: 512, height: 320, cameraWorld, camera, cameraHeight, basis, targetWorld, target,
    preset: preset === 'overview' ? 'ordinary-earth-profile' : 'ordinary-earth-close-profile', query,
    scope: 'Shared geographic free-camera preset over current file-host Earth geometry/relief; no actor, no atlas, not ordinary game FPS; no GPU, browser, visual or native runtime acceptance. Lighting/reflection overrides belong to the harness.' };
  return { ...f, frame, metadata: JSON.parse(JSON.stringify(metadata)) };
}
