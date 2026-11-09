const PALETTE = 'assets/forest/palette.svg';
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const randomSource = seed => {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
};
const point = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));

/** Local east/up/south metres. Requires a zero-height surface frame whose up
 * is radial. This is authored microterrain, not geographic elevation data. */
export function createForestGroundSpec({ body, anchor, frame, sceneSeed = 0x464f5253,
  halfExtent = 120, spacing = 2 } = {}) {
  const cells = 2 * halfExtent / spacing;
  if (!point(body?.center) || !Number.isFinite(body?.radius) || body.radius < 1000 || body.radius > 1e12
    || !point(frame?.origin) || !point(frame?.up) || !point(frame?.east) || !point(frame?.north)
    || !Number.isFinite(anchor?.lat) || !Number.isFinite(anchor?.lon) || anchor.height !== 0
    || !Number.isInteger(sceneSeed) || sceneSeed < 0 || sceneSeed > 0xffffffff
    || !Number.isFinite(halfExtent) || halfExtent < 32 || halfExtent > 256
    || !Number.isFinite(spacing) || spacing < .5 || spacing > 2.5 || !Number.isInteger(cells) || cells > 256)
    throw RangeError('Forest ground requires a bounded metre grid, uint32 seed and surface body/frame');
  const radial = ['x', 'y', 'z'].map(k => frame.origin[k] - body.center[k]);
  const distance = Math.hypot(...radial);
  if (Math.abs(distance - body.radius) > .002 || radial.some((v, i) => Math.abs(v / distance - frame.up[['x', 'y', 'z'][i]]) > 1e-6))
    throw RangeError('Forest ground frame must be on the base sphere with radial up');
  const random = randomSource(sceneSeed ^ 0x47524f55), phases = [random(), random(), random()].map(v => v * Math.PI * 2);
  const count = cells + 1, positions = new Float64Array(count * count * 3), indices = new Uint32Array(cells * cells * 6);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) {
    const x = -halfExtent + i * spacing, z = -halfExtent + j * spacing, r2 = x * x + z * z;
    // Stable sphere sag: subtracting sqrt(R*R-r*r)-R loses tiny relief at large R.
    const sphere = -r2 / (body.radius + Math.sqrt(body.radius * body.radius - r2));
    const clearing = smooth(4, 10, Math.sqrt(r2)), edge = smooth(0, 20, halfExtent - Math.max(Math.abs(x), Math.abs(z)));
    const waves = .5 * Math.sin(2 * Math.PI * (x + .4 * z) / 9 + phases[0])
      + .3 * Math.sin(2 * Math.PI * (z - .3 * x) / 15 + phases[1])
      + .2 * Math.sin(2 * Math.PI * (x - z) / 20 + phases[2]);
    const y = clearing === 0 ? 0 : clearing * (sphere + .18 * waves * edge), at = (j * count + i) * 3;
    positions.set([x, y, z], at); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    if (i < cells && j < cells) {
      const a = j * count + i, b = a + 1, c = a + count;
      indices.set([a, c, b, b, c, c + 1], (j * cells + i) * 6);
    }
  }
  return { body: { ...body, center: { ...body.center } }, anchor: { ...anchor },
    frame: Object.fromEntries(['origin', 'east', 'up', 'north'].map(k => [k, { ...frame[k] }])),
    grid: { halfExtent, spacing, cells }, mesh: { positions, indices,
      bounds: { min: { x: -halfExtent, y: minY, z: -halfExtent }, max: { x: halfExtent, y: maxY, z: halfExtent } } } };
}

function meshDescription(name, positions, normals, indices, uvs) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { const k = i % 3; min[k] = Math.min(min[k], positions[i]); max[k] = Math.max(max[k], positions[i]); }
  if (!positions.length) { min.fill(0); max.fill(0); }
  return { name, positions, normals, indices, uvs, bounds: { min, max }, frontFace: 'ccw',
    groups: [{ start: 0, count: indices.length, materialIndex: 0 }],
    materials: [{ name: 'forest-dry-ground', color: [1, 1, 1], roughness: .95, reflectivity: 0, textureURL: PALETTE }] };
}

/** Independent authoring helper, not scene activation. Publish patch to terrain
 * rendering AND Jolt together; never leave the base sphere as covered support.
 * Both meshes use patch.transform (F64 origin, east/up/south), not world F32.
 * Query through patch/sampleHeight for trunks, never reevaluate the wave formula. */
export function createForestGround(options = {}, runtimeOptions) {
  const { apis, tuftCount = 2500, sceneSeed = 0x464f5253 } = options;
  if (typeof apis?.EngineTerrainRuntimePatch?.createAuthored !== 'function') throw TypeError('Authored terrain runtime API required');
  if (!Number.isInteger(tuftCount) || tuftCount < 0 || tuftCount > 3000) throw RangeError('Forest grass tuft budget 0..3000');
  const spec = createForestGroundSpec(options);
  const patch = apis.EngineTerrainRuntimePatch.createAuthored(spec, runtimeOptions);
  const { positions, normals, indices } = patch.mesh;
  const groundUVs = new Float32Array(positions.length / 3 * 2);
  for (let i = 0; i < groundUVs.length; i += 2) groundUVs.set([1.5 / 8, .5], i);
  // Aliasing is intentional: renderer and physics own exactly one triangle surface.
  const groundMesh = meshDescription('forest-ground', positions, normals, indices, groundUVs);
  const grassPositions = [], grassNormals = [], grassIndices = [], grassUVs = [], tufts = [];
  const random = randomSource(sceneSeed ^ 0x47524153), he = patch.grid.halfExtent;
  function triangle(a, b, c, palette) {
    const u = b.map((v, i) => v - a[i]), v = c.map((value, i) => value - a[i]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...n);
    if (!(length > 1e-10)) throw Error('Degenerate forest grass triangle');
    for (const p of [a, b, c]) {
      grassIndices.push(grassPositions.length / 3); grassPositions.push(...p);
      grassNormals.push(...n.map(value => value / length)); grassUVs.push((palette + .5) / 8, .5);
    }
  }
  for (let attempt = 0; tufts.length < tuftCount && attempt < tuftCount * 4 + 100; attempt++) {
    const x = (random() * 2 - 1) * (he - 1), z = (random() * 2 - 1) * (he - 1), radius = Math.hypot(x, z);
    if (radius < 5 || he - Math.max(Math.abs(x), Math.abs(z)) < 2) continue;
    const fade = smooth(5, 9, radius) * smooth(0, 18, he - Math.max(Math.abs(x), Math.abs(z)));
    if (fade < .08) continue;
    const height = (.12 + random() * .22) * fade, width = .025 + random() * .035;
    const phase = random() * Math.PI, y = patch.queryLocal(x, z).height, start = grassIndices.length;
    for (let blade = 0; blade < 2; blade++) {
      const angle = phase + blade * Math.PI / 2, dx = Math.cos(angle) * width, dz = Math.sin(angle) * width;
      const a = [x - dx, patch.queryLocal(x - dx, z - dz).height, z - dz];
      const b = [x + dx, patch.queryLocal(x + dx, z + dz).height, z + dz];
      const tip = [x + dx * 1.2, y + height, z + dz * 1.2];
      triangle(a, tip, b, blade); triangle(b, tip, a, blade);
    }
    tufts.push(Object.freeze({ x, z, height, indexStart: start, indexCount: 12 }));
  }
  if (tufts.length !== tuftCount) throw Error('Unable to place forest grass within clearing and edge budgets');
  const grassMesh = meshDescription('forest-grass', new Float32Array(grassPositions), new Float32Array(grassNormals),
    new Uint32Array(grassIndices), new Float32Array(grassUVs));
  return { spec, patch, transform: patch.transform, groundMesh, grassMesh, tufts: Object.freeze(tufts),
    sampleHeight: (east, north) => patch.queryLocal(east, -north)?.height ?? null };
}
