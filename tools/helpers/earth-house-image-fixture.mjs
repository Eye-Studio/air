import { buildEarthHouseSkyFixture } from '../earth-house-sky-fixture.mjs';

const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = a => { const length = Math.hypot(...a); return a.map(v => v / length); };
const frozen = a => Object.freeze([...a]);

/** Actual DEM/house image fixture, not a substitute room or a GPU acceptance.
 * Geometry and terrain retain the sky fixture's render origin. Camera/world
 * subtraction and physical altitude are F64 until the final FrameUniform store.
 * Frame getters return defensive copies: consumers cannot mutate the snapshot.
 */
export async function buildEarthHouseImageFixture(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Reflect.ownKeys(options).some(key => !['width', 'height', 'sceneSeed', 'assetRoot'].includes(key))) {
    throw TypeError('Invalid Earth house image fixture options');
  }
  const { width = 128, height = 96, ...sceneOptions } = options;
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 4096)) {
    throw RangeError('Invalid Earth house image dimensions');
  }
  const sky = await buildEarthHouseSkyFixture({ ...sceneOptions, directionCount: 1 });
  const outside = sky.samples.find(s => s.name === 'doorway-outside');
  const deep = sky.samples.find(s => s.name === 'interior-deep');
  if (!outside || !deep) throw Error('Authored floor receiver missing');
  const positionWorld = outside.worldPosition.map((v, i) => v + sky.north[i] * 4 + sky.up[i] * 2);
  const targetWorld = deep.worldPosition.map((v, i) => v + sky.up[i] * 0.9);
  const forward = normalize(sub(targetWorld, positionWorld));
  const right = normalize(cross(sky.up, forward));
  const up = cross(forward, right);
  const position = sub(positionWorld, sky.renderOrigin);
  const bodyCenter = sub(sky.worldCenter, sky.renderOrigin);
  const physicalHeight = Math.hypot(...sub(positionWorld, sky.worldCenter)) - sky.geometry.body_radius;
  const sunDirection = normalize(sky.up.map((v, i) => v * 0.6 - sky.north[i] * 0.8));
  const frame = new Float32Array(128);
  frame.set([width, height, 0, 0]);
  frame.set([...position, 60], 4);
  frame[11] = Math.hypot(...sub(targetWorld, positionWorld));
  frame[13] = 1; // Shadows on; ambient and reflection flags remain off.
  frame[14] = 3;
  frame[18] = 1;
  frame[21] = 1; // Exposure, not ambient (flags2.x).
  frame[24] = 60;
  frame[27] = sky.geometry.spheres.length;
  frame[31] = sky.geometry.boxes.length;
  frame.set([...sunDirection, 36], 40);
  frame.set([1, 0.00465, 1, 1], 44);
  frame[48] = 1;
  frame.set([...bodyCenter, physicalHeight], 56);
  frame.set([...sky.renderOrigin, 1], 60); // uRenderSolverMode() is renderOriginPad.w.
  frame.set(forward, 72); frame.set(right, 76); frame.set(up, 80);
  frame[89] = sky.geometry.body_radius;
  frame[119] = -1; // No previous-presented correspondence.
  if (!frame.every(Number.isFinite)) throw RangeError('Earth house image frame overflows F32');
  const snapshot = frozen(frame);
  const copy = pathEnabled => { const result = new Float32Array(snapshot); result[63] = pathEnabled ? 1 : 0; return result; };
  return Object.freeze({
    ...sky, skyFixture: sky, width, height, W: width, H: height,
    camera: Object.freeze({ positionWorld: frozen(positionWorld), targetWorld: frozen(targetWorld),
      position: frozen(position), forward: frozen(forward), right: frozen(right), up: frozen(up), physicalHeight, fov: 60 }),
    sunDirection: frozen(sunDirection),
    get frame() { return copy(true); },
    frames: Object.freeze({ get pathOn() { return copy(true); }, get pathOff() { return copy(false); } }),
  });
}
