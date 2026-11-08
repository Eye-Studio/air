import { createLocalFogVolume } from '../world/local-fog-volume.mjs';

const TEXTURE_URL = 'assets/forest/palette.svg';
const xyz = p => [p.x, p.y, p.z];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const subtract = (a, b) => a.map((x, i) => x - b[i]);
const finitePoint = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));

/** Shared authored geometry only. Mesh winding is outward CCW in local
 * east/up/south coordinates; hosts must select the matching front-face policy.
 * Trunk boxes are physics only, never duplicate ray-rendered tree geometry. */
export function createForestScene({ apis, maxSpheres = 32, playerIndex = 0, bodyCenter, bodyRadius,
  normalize3, playerCollisionRadius = .36, playerGroundOffset = .89, sceneSeed = 0x464f5253 } = {}) {
  if (typeof apis?.EngineScene?.createDefaultScene !== 'function' || typeof apis.EngineScene.createLocalBox !== 'function'
    || typeof normalize3 !== 'function') throw TypeError('Shared scene factories and normalize3 required');
  // Ordinary shared player ownership is slot0. Do not populate preceding slots
  // with hidden prop spheres in a supposedly player-only scene.
  if (playerIndex !== 0 || !Number.isInteger(maxSpheres) || maxSpheres < 1 || maxSpheres > 32)
    throw RangeError('Forest requires player slot0 and sphere capacity1..32');
  if (!finitePoint(bodyCenter) || !Number.isFinite(bodyRadius) || bodyRadius < 1000 || bodyRadius > 1e12
    || !Number.isFinite(playerCollisionRadius) || playerCollisionRadius <= 0 || playerCollisionRadius > 2
    || !Number.isFinite(playerGroundOffset) || playerGroundOffset < playerCollisionRadius || playerGroundOffset > 4
    || !Number.isInteger(sceneSeed) || sceneSeed < 0 || sceneSeed > 0xffffffff)
    throw RangeError('Finite forest body/player parameters and uint32 scene seed required');
  const built = apis.EngineScene.createDefaultScene({ sceneMode: 'forest', spawnMode: 'surface',
    maxSpheres: playerIndex + 1, playerIndex, bodyCenter, bodyRadius, normalize3,
    playerCollisionRadius, playerGroundOffset, sceneSeed });
  const anchor = Object.freeze({ ...built.startFrame.origin });
  const axes = Object.freeze([xyz(built.startFrame.east), xyz(built.startFrame.up), xyz(built.startFrame.north).map(x => -x)]
    .map(a => Object.freeze(a)));
  if (!finitePoint(anchor) || axes.some(a => !a.every(Number.isFinite))) throw Error('Finite forest surface frame required');
  const anchorArray = xyz(anchor), positions = [], normals = [], uvs = [], indices = [], sceneObjects = [], trees = [];
  let state = (sceneSeed ^ 0xa341316c) >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
  const toMesh = delta => axes.map(axis => Math.fround(dot(delta, axis)));
  function triangle(a, b, c, palette) {
    const u = subtract(b, a), v = subtract(c, a);
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...normal); if (!(length > 1e-8)) throw Error('Degenerate forest triangle');
    const unit = normal.map(x => Math.fround(x / length));
    for (const p of [a, b, c]) {
      indices.push(positions.length / 3); positions.push(...p); normals.push(...unit); uvs.push((palette + .5) / 8, .5);
      p.forEach((x, i) => { minimum[i] = Math.min(minimum[i], x); maximum[i] = Math.max(maximum[i], x); });
    }
  }
  const spawn = built.localSurfacePoint(0, playerGroundOffset, 0);
  built.playerSphere.pos = spawn;
  for (let z = -12; z <= 12; z++) for (let x = -12; x <= 12; x++) {
    const east = x * 8 + (random() - .5) * 4, north = -(z * 8 + (random() - .5) * 4);
    const height = 10 + random() * 8, radius = .22 + random() * .18, trunkHeight = height * .78;
    if (Math.hypot(east, north) < 3 + playerCollisionRadius + radius * Math.SQRT2) continue;
    const base = built.localSurfacePoint(east, 0, north), baseDelta = subtract(xyz(base), anchorArray);
    const collider = apis.EngineScene.createLocalBox(built, `forest-trunk-${x + 12}-${z + 12}`,
      east, trunkHeight / 2, north, radius, trunkHeight / 2, radius, { r: .23, g: .16, b: .10 });
    collider.renderable = false; collider.static = true; collider.friction = .8; collider.restitution = 0;
    sceneObjects.push(collider);
    const treeAxes = [xyz(collider.axisX), xyz(collider.axisY), xyz(collider.axisZ)];
    // Subtract the F64 anchor before adding centimetre-scale tree offsets,
    // then convert to F32 only after projection into the mesh frame.
    const vertex = p => toMesh(baseDelta.map((value, c) => value + treeAxes.reduce((sum, a, j) => sum + a[c] * p[j], 0)));
    const start = indices.length, parts = [];
    const part = (kind, build) => { const at = indices.length; build(); parts.push(Object.freeze({ kind, start: at, count: indices.length - at })); };
    const phase = random() * Math.PI * 2, topRadius = radius * (.30 + random() * .10);
    part('trunk', () => {
      const ring = (r, y) => Array.from({ length: 8 }, (_, i) => vertex([r * Math.cos(phase + i * Math.PI / 4), y, r * Math.sin(phase + i * Math.PI / 4)]));
      const bottom = ring(radius, 0), top = ring(topRadius, trunkHeight), lo = vertex([0, 0, 0]), hi = vertex([0, trunkHeight, 0]);
      for (let i = 0; i < 8; i++) {
        const next = (i + 1) % 8;
        triangle(bottom[i], top[i], bottom[next], i % 2); triangle(bottom[next], top[i], top[next], i % 2);
        triangle(lo, bottom[i], bottom[next], 1); triangle(hi, top[next], top[i], 0);
      }
    });
    const crownRadius = 2.3 + random() * 1.05;
    for (let layer = 0; layer < 3; layer++) part('canopy', () => {
      const bottomY = height * [.25, .43, .62][layer], topY = height * [.72, .88, 1][layer];
      const crown = crownRadius * [1, .76, .49][layer], turn = phase + layer * .53;
      const shift = [(random() - .5) * .35, (random() - .5) * .35];
      const ring = Array.from({ length: 7 }, (_, i) => {
        const r = crown * (.88 + random() * .22), a = turn + i * Math.PI * 2 / 7;
        return vertex([shift[0] + r * Math.cos(a), bottomY, shift[1] + r * Math.sin(a)]);
      });
      const center = vertex([shift[0], bottomY, shift[1]]);
      const tip = vertex([shift[0] + (random() - .5) * .5, topY, shift[1] + (random() - .5) * .5]);
      for (let i = 0; i < 7; i++) {
        const next = (i + 1) % 7;
        triangle(ring[i], tip, ring[next], 2 + Math.floor(random() * 5));
        triangle(center, ring[i], ring[next], 7);
      }
    });
    trees.push(Object.freeze({ east, north, height, trunkHeight, radius, indexStart: start,
      indexCount: indices.length - start, parts: Object.freeze(parts) }));
  }
  if (trees.length < 400 || trees.length > 700 || indices.length / 3 > 50000) throw Error('Forest geometry budget exceeded');
  const mesh = { name: 'forest', positions: new Float32Array(positions), normals: new Float32Array(normals),
    uvs: new Float32Array(uvs), indices: new Uint32Array(indices),
    groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
    materials: [{ name: 'forest-palette', color: [1, 1, 1], roughness: .9, reflectivity: 0, textureURL: TEXTURE_URL }],
    bounds: { min: minimum, max: maximum }, frontFace: 'ccw' };
  const fogCenter = anchorArray.map((v, i) => v + axes[1][i] * 20);
  return { ...built, spheres: [built.playerSphere], sceneMode: 'forest', orbitalRing: null, sceneObjects,
    forest: { mesh, textureURL: TEXTURE_URL, anchor, axes, trees: Object.freeze(trees),
      fog: createLocalFogVolume({ center: fogCenter, axes: axes.map(a => [...a]), radii: [250, 40, 250],
        coreRadius: .7, visibilityMeters: 100, visibilityTransmission: .01 }) } };
}
