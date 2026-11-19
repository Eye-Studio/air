import { createLocalFogVolume } from '../world/local-fog-volume.mjs';
import { createForestGround } from './forest-ground.mjs';

const TEXTURE_URL = 'assets/forest/bark.png';
const xyz = p => [p.x, p.y, p.z];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const subtract = (a, b) => a.map((x, i) => x - b[i]);
const finitePoint = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));

/** Shared authored geometry only. Mesh winding is outward CCW in local
 * east/up/south coordinates; hosts must select the matching front-face policy.
 * Trunk boxes are physics only, never duplicate ray-rendered tree geometry. */
export function createForestScene({ apis, maxSpheres = 32, playerIndex = 0, bodyCenter, bodyRadius,
  normalize3, playerCollisionRadius = .36, playerGroundOffset = .89, sceneSeed = 0x464f5253,
  includeLodRepresentations = false } = {}) {
  if (typeof apis?.EngineScene?.createDefaultScene !== 'function' || typeof apis.EngineScene.createLocalBox !== 'function'
    || typeof apis?.EngineTerrainRuntimePatch?.createAuthored !== 'function'
    || typeof apis?.EngineWorld?.worldToLatLon !== 'function'
    || typeof normalize3 !== 'function') throw TypeError('Shared scene, authored terrain, world and normalize3 APIs required');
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
  const ground = createForestGround({ apis, body: { center: bodyCenter, radius: bodyRadius, geodeticModel: 'sphere' },
    anchor: { ...apis.EngineWorld.worldToLatLon(anchor, bodyCenter), height: 0 }, frame: built.startFrame, sceneSeed });
  built.terrainPatch = ground.patch;
  // Use the published triangle field for spawn, trunks and downstream placement.
  // createLocalBox still derives its radial basis at this grounded world point.
  built.localSurfacePoint = (east, height, north) => {
    if (![east, height, north].every(Number.isFinite)) throw RangeError('Finite forest surface coordinates required');
    const y = ground.sampleHeight(east, north);
    if (y === null) throw RangeError('Forest surface point outside authored terrain patch');
    return ground.patch.localToWorld({ x: east, y: y + height, z: -north });
  };
  if (includeLodRepresentations !== false && includeLodRepresentations !== true)
    throw TypeError('includeLodRepresentations must be boolean');
  const anchorArray = xyz(anchor), positions = [], normals = [], uvs = [], indices = [], sceneObjects = [], trees = [];
  const simplifiedIndices = includeLodRepresentations ? [] : null;
  let state = (sceneSeed ^ 0xa341316c) >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
  const toMesh = delta => axes.map(axis => Math.fround(dot(delta, axis)));
  function addVertex(p, normal, uv) {
    const index = positions.length / 3;
    positions.push(...p); normals.push(...normal); uvs.push(...uv);
    p.forEach((x, i) => { minimum[i] = Math.min(minimum[i], x); maximum[i] = Math.max(maximum[i], x); });
    return index;
  }
  const spawn = built.localSurfacePoint(0, playerGroundOffset, 0);
  built.playerSphere.pos = spawn;
  for (let z = -16; z <= 16; z++) for (let x = -16; x <= 16; x++) {
    const east = x * 6 + (random() - .5) * 3, north = -(z * 6 + (random() - .5) * 3);
    const height = 30 + random() * 16, radius = .24 + random() * .20, trunkHeight = height;
    if (Math.hypot(east, north) < 3 + playerCollisionRadius + radius * Math.SQRT2) continue;
    const base = built.localSurfacePoint(east, 0, north), baseDelta = subtract(xyz(base), anchorArray);
    const frame = apis.EngineScene.createLocalBox(built, 'forest-frame', east, 0, north, radius, 1, radius);
    const treeAxes = [xyz(frame.axisX), xyz(frame.axisY), xyz(frame.axisZ)];
    // Subtract the F64 anchor before adding centimetre-scale tree offsets,
    // then convert to F32 only after projection into the mesh frame.
    const offset = p => treeAxes[0].map((_, c) => treeAxes.reduce((sum, a, j) => sum + a[c] * p[j], 0));
    const vertex = p => { const d = offset(p); return toMesh(baseDelta.map((value, c) => value + d[c])); };
    const start = indices.length, parts = [];
    const part = (kind, build) => { const at = indices.length; build(); parts.push(Object.freeze({ kind, start: at, count: indices.length - at })); };
    const phase = random() * Math.PI * 2, leanAngle = random() * Math.PI * 2;
    const lean = height * (.025 + random() * .035), bow = (random() - .5) * .8;
    const rings = [0, 3 / height, .48, 1].map(t => Object.freeze({
      center: Object.freeze([Math.cos(leanAngle) * lean * t * t - Math.sin(leanAngle) * bow * Math.sin(Math.PI * t),
        height * t, Math.sin(leanAngle) * lean * t * t + Math.cos(leanAngle) * bow * Math.sin(Math.PI * t)]),
      radius: radius * (1 - .82 * t) }));
    const meshNormal = n => {
      const world = offset(n), local = axes.map(a => dot(world, a)), length = Math.hypot(...local);
      return local.map(v => Math.fround(v / length));
    };
    // No extra placement RNG draws. Endpoints duplicate only the UV seam;
    // hard cap normals have their own vertices. All irregularity stays inward.
    const ringPoints = rings.map((r, j) => Array.from({ length: 8 }, (_, i) => {
      const angle = phase + i * Math.PI / 4;
      const scale = .94 + .025 * Math.sin(3 * angle + phase + j * .7) + .015 * Math.cos(5 * angle - j * .4);
      return vertex([r.center[0] + r.radius * scale * Math.cos(angle), r.center[1],
        r.center[2] + r.radius * scale * Math.sin(angle)]);
    }));
    const ringVertices = rings.map((r, j) => {
      const tangent = subtract(rings[Math.min(3, j + 1)].center, rings[Math.max(0, j - 1)].center);
      return Array.from({ length: 9 }, (_, i) => {
        const angle = phase + (i % 8) * Math.PI / 4, c = Math.cos(angle), s = Math.sin(angle);
        const normal = meshNormal([c, .82 * radius / height - (c * tangent[0] + s * tangent[2]) / tangent[1], s]);
        // Panel2 has a two-texel gutter; V repeats every four metres.
        return addVertex(ringPoints[j][i % 8], normal, [(256 + 2.5 + i / 8 * 123) / 1024, r.center[1] / 4]);
      });
    });
    const caps = [0, 3].map((j, end) => {
      const normal = meshNormal([0, end ? 1 : -1, 0]), uv = [(end ? .5 : 1.5) / 8, .5];
      return { center: addVertex(vertex(rings[j].center), normal, uv),
        rim: ringPoints[j].map(p => addVertex(p, normal, uv)) };
    });
    const colliderStart = sceneObjects.length;
    for (let segment = 0; segment < 3; segment++) {
      const lo = rings[segment], hi = rings[segment + 1], delta = offset(subtract(hi.center, lo.center));
      const length = Math.hypot(...delta), up = delta.map(v => v / length);
      const rightRaw = treeAxes[0].map((v, i) => v - up[i] * dot(treeAxes[0], up));
      const rightLength = Math.hypot(...rightRaw), right = rightRaw.map(v => v / rightLength);
      const south = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
      const object = a => ({ x: a[0], y: a[1], z: a[2] });
      const midpoint = offset(lo.center.map((v, i) => (v + hi.center[i]) / 2));
      // Physics-only segment bounds include the horizontal end rings. The first
      // bend is at 3m, so walking/jumping contacts follow the visible low trunk.
      sceneObjects.push({ ...frame, name: `forest-trunk-${x + 16}-${z + 16}-${segment}`,
        center: object(xyz(base).map((v, i) => v + midpoint[i])),
        axisX: object(right), axisY: object(up), axisZ: object(south),
        half: { x: lo.radius, y: length / 2 + lo.radius * Math.sqrt(Math.max(0, 1 - dot(treeAxes[1], up) ** 2)), z: lo.radius },
        renderable: false, static: true, friction: .8, restitution: 0 });
      part('trunk', () => {
        const bottom = ringVertices[segment], top = ringVertices[segment + 1];
        for (let i = 0; i < 8; i++) {
          const next = i + 1;
          indices.push(bottom[i], top[i], bottom[next], bottom[next], top[i], top[next]);
          if (segment === 0) indices.push(caps[0].center, caps[0].rim[i], caps[0].rim[next % 8]);
          if (segment === 2) indices.push(caps[1].center, caps[1].rim[next % 8], caps[1].rim[i]);
        }
      });
    }
    // Optional four-sided end-to-end prism for hierarchical LOD only. Default
    // scene creation skips simplified indices and never allocates voxel bricks.
    let simplified = null;
    if (simplifiedIndices) {
      const simplifiedStart = simplifiedIndices.length;
      const bottom = ringVertices[0], top = ringVertices[3];
      for (const i of [0, 2, 4, 6]) {
        const next = (i + 2) % 8;
        simplifiedIndices.push(bottom[i], top[i], bottom[next], bottom[next], top[i], top[next]);
      }
      simplifiedIndices.push(caps[0].center, caps[0].rim[0], caps[0].rim[2],
        caps[0].center, caps[0].rim[2], caps[0].rim[4],
        caps[0].center, caps[0].rim[4], caps[0].rim[6],
        caps[0].center, caps[0].rim[6], caps[0].rim[0]);
      simplifiedIndices.push(caps[1].center, caps[1].rim[2], caps[1].rim[0],
        caps[1].center, caps[1].rim[4], caps[1].rim[2],
        caps[1].center, caps[1].rim[6], caps[1].rim[4],
        caps[1].center, caps[1].rim[0], caps[1].rim[6]);
      const errorBoundMeters = radius + lean + Math.abs(bow) + rings[1].radius;
      simplified = Object.freeze({ firstIndex: simplifiedStart, indexCount: simplifiedIndices.length - simplifiedStart,
        errorBoundMeters, errorCertified: true });
    }
    trees.push(Object.freeze({ east, north, height, trunkHeight, radius, groundHeight: ground.sampleHeight(east, north), indexStart: start,
      indexCount: indices.length - start, parts: Object.freeze(parts), rings: Object.freeze(rings), colliderStart, colliderCount: 3,
      ...(simplified ? { simplified } : null) }));
  }
  const grassRange = Object.freeze({ start: indices.length, count: ground.grassMesh.indices.length, vertexStart: positions.length / 3 });
  const grass = ground.grassMesh;
  for (let i = 0; i < grass.positions.length; i += 3) {
    const p = Array.from(grass.positions.subarray(i, i + 3));
    positions.push(...p); normals.push(...grass.normals.subarray(i, i + 3));
    uvs.push(...grass.uvs.subarray(i / 3 * 2, i / 3 * 2 + 2));
    p.forEach((value, k) => { minimum[k] = Math.min(minimum[k], value); maximum[k] = Math.max(maximum[k], value); });
  }
  for (const index of grass.indices) indices.push(index + grassRange.vertexStart);
  // Ground is rendered through terrainPatch, never duplicated in this mesh.
  if (trees.length < 1000 || trees.length > 1200 || indices.length / 3 > 80000
    || positions.length * 4 + normals.length * 4 + uvs.length * 4 + indices.length * 4 >= 7 * 1024 ** 2)
    throw Error('Forest geometry budget exceeded');
  const mesh = { name: 'forest', positions: new Float32Array(positions), normals: new Float32Array(normals),
    uvs: new Float32Array(uvs), indices: new Uint32Array(indices),
    groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
    materials: [{ name: 'forest-palette', color: [1, 1, 1], roughness: .9, reflectivity: 0, textureURL: TEXTURE_URL }],
    bounds: { min: minimum, max: maximum }, frontFace: 'ccw' };
  // Parallel simplified index buffer only when LOD representations are requested.
  // Never appended to mesh.indices; fog, grass, physics and casters stay intact.
  const simplified = simplifiedIndices ? Object.freeze({
    indices: new Uint32Array(simplifiedIndices),
    errorCertified: true,
    representation: 'four-sided-end-prism',
  }) : null;
  const fogCenter = anchorArray.map((v, i) => v + axes[1][i] * 20);
  return { ...built, spheres: [built.playerSphere], sceneMode: 'forest', orbitalRing: null, sceneObjects,
    forest: { mesh, simplified, textureURL: TEXTURE_URL, anchor, axes, trees: Object.freeze(trees), ground, grassRange,
      fog: createLocalFogVolume({ center: fogCenter, axes: axes.map(a => [...a]), radii: [250, 160, 250],
        coreRadius: .7, visibilityMeters: 40, visibilityTransmission: .01 }) } };
}
