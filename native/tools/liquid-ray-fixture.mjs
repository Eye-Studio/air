import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createLiquidSurfaceSpec, reconstructLiquidSurfaceReference } from '../../engine/water/surface-field.mjs';
import { intersectLiquidSurfaceReference } from '../../engine/water/surface-rays-reference.mjs';

export function makeLiquidRayFixtures() {
  const fixtures = [];
  function add(name, spec, nodes, rays, maxCells = 256) {
    const field = new Float32Array(32 + nodes.length);
    field.set([1, 1, ...spec.dimensions.slice(0, 2), spec.dimensions[2], spec.isoLevel, 0, 0, ...spec.min, spec.support, ...spec.step, spec.particleVolume]);
    field.set(nodes, 32);
    const rayData = rays.flatMap(ray => [...ray.origin, ray.tMin ?? 0, ...ray.direction, ray.tMax ?? 10, maxCells, 0, 0, 0]);
    const expected = rays.map((_, i) => {
      const packed = rayData.slice(i * 12, i * 12 + 12).map(Math.fround);
      return intersectLiquidSurfaceReference({ spec, nodes: field.subarray(32) }, { origin: packed.slice(0, 3), direction: packed.slice(4, 7), tMin: packed[3], tMax: packed[7] });
    });
    fixtures.push({ name, field: Array.from(field), rays: rayData, expected });
  }
  function authored(name, density, rays, options = {}, maxCells = 256) {
    const spec = createLiquidSurfaceSpec({ min: [0, 0, 0], step: [.25, .25, .25], dimensions: [5, 5, 5], support: .25, particleVolume: .015625, isoLevel: 4, ...options });
    const nodes = new Float32Array(spec.nodeCount * 4);
    const [nx, ny, nz] = spec.dimensions;
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) nodes[((z * ny + y) * nx + x) * 4] = density(...[x, y, z].map((i, k) => spec.coordinates[k][i]));
    add(name, spec, nodes, rays, maxCells);
  }
  authored('liquid-plane', x => 4 + x - .5, [
    { origin: [-1, .2, .3], direction: [2, 0, 0] },
    { origin: [.8, .2, .3], direction: [-1, 0, 0] },
    { origin: [-1, 2, .3], direction: [1, 0, 0] },
    { origin: [-1, .2, .3], direction: [1, 0, 0], tMax: 1.4 },
    { origin: [.5, .2, .3], direction: [1, 0, 0], tMin: .001 },
  ]);
  authored('liquid-multiple-cubic-crossings', (x, y, z) => 4 + (x - .2) * (y - .4) * (z - .6), [
    { origin: [-.1, -.1, -.1], direction: [1, 1, 1] },
    { origin: [-.1, -.1, -.1], direction: [1, 1, 1], tMin: .35 },
    { origin: [-.1, -.1, -.1], direction: [1, 1, 1], tMin: .55 },
    { origin: [1.1, 1.1, 1.1], direction: [-1, -1, -1] },
  ]);
  const unitCell = { step: [1, 1, 1], dimensions: [2, 2, 2] };
  authored('liquid-three-roots-one-cell', (x, y, z) => 4 + (x - .2) * (y - .4) * (z - .6), [
    { origin: [0, 0, 0], direction: [1, 1, 1] },
    { origin: [0, 0, 0], direction: [1, 1, 1], tMin: .3 },
    { origin: [0, 0, 0], direction: [1, 1, 1], tMin: .5 },
  ], unitCell);
  authored('liquid-regular-tangent', (x, y, z) => 4 + (x - .5) * (y - .5) + z - .5,
    [{ origin: [0, 0, .5], direction: [1, 1, 0] }], unitCell);
  authored('liquid-near-tangent-miss', (x, y, z) => 4 + (x - .5) * (y - .5) + z - .5 + 1e-5,
    [{ origin: [0, 0, .5], direction: [1, 1, 0] }], unitCell);
  authored('liquid-shallow-positive-miss', x => 4 + 1e-5 + 1e-4 * x,
    [{ origin: [0, .2, .3], direction: [1, 0, 0] }], unitCell);
  authored('liquid-inclusive-outgoing-face', x => 3 + x,
    [{ origin: [1, .2, .3], direction: [1, 0, 0] }], unitCell);
  authored('liquid-exact-budget-miss', x => 5 + x,
    [{ origin: [0, .2, .3], direction: [1, 0, 0] }], unitCell, 1);
  authored('liquid-low-density-miss', x => Math.fround(1e-8) + 1e-11 + 1e-8 * x,
    [{ origin: [0, .5, .5], direction: [1, 0, 0] }], { ...unitCell, isoLevel: 1e-8 });
  authored('liquid-nonbinary-tangent-unresolved', (x, y, z) => 16 + (13 * x - 1) * (13 * y - 1) + z - .5,
    [{ origin: [0, 0, .5], direction: [1, 1, 0] }], { ...unitCell, isoLevel: 16 });
  const unresolved = fixtures.at(-1);
  if (Math.abs(unresolved.expected[0].t - 1 / 13) > 1e-10) throw new Error('nonbinary tangent oracle');
  unresolved.referenceHit = unresolved.expected[0];
  unresolved.expected = [{ valid: false, exhausted: false }];
  authored('liquid-earlier-uncertainty-later-root', (x, y, z) => 64 + (7 * x - 1) * (7 * y - 1) * (z - .625) + z - x,
    [{ origin: [0, 0, 0], direction: [1, 1, 1] }], { ...unitCell, isoLevel: 64 });
  const mixed = fixtures.at(-1);
  if (Math.abs(mixed.expected[0].t - 1 / 7) > 1e-7) throw new Error('mixed tangent oracle');
  mixed.referenceHit = mixed.expected[0]; mixed.expected = [{ valid: false, exhausted: false }];
  const spec = createLiquidSurfaceSpec({ min: [-.24, -.18, -.16], step: [.04, .03, .02], dimensions: [13, 13, 17], support: .06, particleVolume: .000216, isoLevel: .5 });
  const field = reconstructLiquidSurfaceReference(new Float32Array([-.02, .03, -.01, 1, .04, -.02, .025, 1]), spec);
  add('liquid-reconstructed-off-axis', spec, field.nodes, [
    { origin: [-.3, .03, -.01], direction: [1, 0, 0] },
    { origin: [-.02, .03, -.01], direction: [0, 1, 0] },
    { origin: [.04, -.02, .3], direction: [0, 0, -2] },
    { origin: [.3, .3, .3], direction: [-1, 0, 0] },
  ]);
  const exhausted = structuredClone(fixtures[0]); exhausted.name = 'liquid-budget-exhausted';
  exhausted.rays = [-1, .2, .3, 0, 1, 0, 0, 10, 1, 0, 0, 0];
  exhausted.expected = [{ valid: false, exhausted: true }]; fixtures.push(exhausted);
  const malformed = structuredClone(fixtures[0]); malformed.name = 'liquid-invalid-header'; malformed.field[2] = 1.5;
  malformed.expected = malformed.expected.map(() => ({ valid: false, exhausted: false })); fixtures.push(malformed);
  return fixtures;
}

export function validateLiquidRayResults(fixtures, results) {
  if (fixtures.length !== results.length) throw new Error('liquid ray result count');
  let hits = 0, maxDistanceError = 0, maxNormalError = 0;
  fixtures.forEach((fixture, c) => {
    const result = results[c];
    if (result.name !== fixture.name || result.actual.length !== fixture.expected.length * 8 || !result.actual.every(Number.isFinite)) throw new Error('liquid ray result layout');
    fixture.expected.forEach((expected, i) => {
      const [t, ...rest] = result.actual.slice(i * 8, i * 8 + 8), normal = rest.slice(0, 3);
      const [valid, exhausted, entering] = rest.slice(3);
      const fail = reason => { throw new Error(`${fixture.name}/${i}: ${reason}`); };
      if (valid !== Number(expected.valid) || exhausted !== Number(expected.exhausted)) fail('validity/budget');
      if (!expected.valid) return;
      if (expected.t < 0) { if (t !== -1) fail('false hit'); return; }
      hits++;
      const distanceError = Math.abs(t - expected.t), normalError = Math.hypot(...normal.map((n, k) => n - expected.normal[k]));
      if (t < 0 || distanceError > 2e-4 || normalError > .002 || entering !== Number(expected.entering)) fail(`intersection ${distanceError}/${normalError}`);
      maxDistanceError = Math.max(maxDistanceError, distanceError); maxNormalError = Math.max(maxNormalError, normalError);
    });
  });
  return { cases: fixtures.length, hits, maxDistanceError, maxNormalError };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[3]) console.log(JSON.stringify(validateLiquidRayResults(JSON.parse(fs.readFileSync(process.argv[2])), JSON.parse(fs.readFileSync(process.argv[3])))));
  else { const fixtures = makeLiquidRayFixtures(); fs.writeFileSync(process.argv[2], JSON.stringify(fixtures)); console.log(`wrote ${fixtures.length} liquid ray fixtures`); }
}
