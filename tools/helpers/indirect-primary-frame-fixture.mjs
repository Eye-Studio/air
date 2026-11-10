import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';
import { buildCurrentEarthSurfaceFixture } from './current-earth-surface-fixture.mjs';

const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = a => { const length = Math.hypot(...a); return a.map(v => v / length); };

/** Current file-host Earth inputs and real primary shader, not a synthetic G-buffer.
 * This only constructs CPU inputs/source; it does not compile or dispatch a GPU.
 */
export async function buildIndirectPrimaryFrameFixture({ width = 128, height = 96, pointFetch } = {}) {
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 512)) {
    throw new RangeError('Indirect primary dimensions must be integers in 1..512');
  }
  const scene = await buildCurrentEarthSurfaceFixture({ pointFetch });
  const m = scene.metadata;
  const outside = m.receivers.find(r => r.name === 'doorway-outside');
  const near = m.receivers.find(r => r.name === 'doorway-near');
  if (!outside || !near) throw new Error('Current Earth doorway receivers required');
  const cameraWorld = outside.worldPosition.map((v, i) => v + m.north[i] * 6 + m.up[i] * 2.2);
  const targetWorld = near.worldPosition.map((v, i) => v + m.up[i] * .9);
  const camera = sub(cameraWorld, m.origin), target = sub(targetWorld, m.origin);
  const forward = normalize(sub(targetWorld, cameraWorld));
  // EngineCamera.getBallCameraBasis and browser free-camera convention.
  const right = normalize(cross(m.up, forward));
  const up = normalize(cross(forward, right));
  const cameraHeight = Math.hypot(...sub(cameraWorld, m.bodyCenter)) - m.radius;
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    orbitalGeometry: false, primaryWater: false, cloudTransport: false,
    lineLighting: false, pointDiffuseSky: true, physicalIndirect: true };
  const counts = { spheres: scene.geometry.spheres.length, boxes: scene.geometry.boxes.length };
  if (counts.spheres > params.maxSpheres || counts.boxes > 32) {
    throw new RangeError('Current Earth geometry exceeds fixed pack32 capacity');
  }
  // Offsets: rhi/webgpu-uniforms.js writeWebGPUUniforms. Keep the current
  // body/origin/atmosphere/terrain reference, changing only this diagnostic view.
  const frame = scene.frame.slice();
  frame[0] = width; frame[1] = height;
  frame.set(camera, 4);
  frame[11] = Math.hypot(...sub(targetWorld, cameraWorld));
  frame[27] = counts.spheres; frame[31] = counts.boxes;
  frame[59] = cameraHeight;
  frame[63] = 1; // renderSolverMode: physical indirect enabled.
  frame.set(forward, 72); frame.set(right, 76); frame.set(up, 80);
  frame[123] = 1; // stochasticSampleTick, independent of previous-camera history.
  if (!frame.every(Number.isFinite)) throw new RangeError('Indirect primary frame overflows F32');

  const h = await loadRayTransport('glass');
  vm.runInNewContext(readFileSync(new URL('../../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'),
    { window: h.window });
  const selector = h.window.EngineWgslModuleSelector;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', { ...params, pruneStageFunctions: false });
  const trace = selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray, 'trace', params), 'traceMain');
  const contracts = h.window.EngineWebGPUProPipelines.getProResourceContracts();
  const metadata = { version: 1, width, height, radius: m.radius, origin: [...m.origin], camera, target,
    cameraWorld, targetWorld, cameraHeight, basis: { forward, right, up },
    fov: frame[7], params, counts, packing: { maxSpheres: 32, maxBoxes: 32,
      sphereStrideFloats: 16, boxStrideFloats: 24 },
    receiverNames: { outside: outside.name, near: near.name },
    realdata: { source: m.source, pointStatus: m.pointStatus, pointDetail: m.pointDetail,
      requests: m.requests, assetMounts: m.assetMounts, sceneSeed: m.sceneSeed,
      reliefVersion: m.reliefVersion, grid: m.grid },
    scope: 'Current Earth house/ETOPO file-host frame and primary source; no synthetic G-buffer, GPU, visual, native or performance acceptance.' };
  return { scene, frame, metadata: JSON.parse(JSON.stringify(metadata)),
    program: { canonical, trace, selector, contracts } };
}
