import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPlanetMeshFixtureField, hash, analyzePlanetMeshSeedReport,
  planetMeshSeedRayAt, planetMeshPackedTriangleDepth } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';
import { createConformingReliefMesh } from '../engine/terrain/conforming-relief-mesh.mjs';
import { PLANET_MESH_SEED_WGSL } from '../shaders/webgpu/planet-mesh-seed.mjs';

const ROOT = resolve(import.meta.dirname, '..'), RAD = Math.PI / 180;
export async function buildConformingReliefGPUFixture({ assetRoot } = {}) {
  const { relief, pointMetadata: meta, source: identity } = await loadPlanetMeshFixtureField({ assetRoot });
  if (identity.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Conforming GPU terrain identity');
  const provider = preparePolynomialReliefSource({ snapshot: snapshotMeshReliefSource(relief, { radius: identity.radius }), generation: identity.packetSha256 });
  const source = { ...identity, geometryMethod: 'conforming-canonical-local-v1' }, cases = [], meshes = [];
  for (const spec of [{ name: 'near', x0: 30.25, y0: 30.25, x1: 33.75, y1: 33.75, clearance: 2 },
    { name: 'far', x0: 255.25, y0: 255.25, x1: 258.75, y1: 258.75, clearance: 50 }]) {
    const rectangle = { west: meta.origin[0] + meta.step[0] * spec.x0, east: meta.origin[0] + meta.step[0] * spec.x1,
      south: meta.origin[1] + meta.step[1] * spec.y1, north: meta.origin[1] + meta.step[1] * spec.y0 };
    const start = performance.now(), mesh = createConformingReliefMesh({ source: provider, rectangle, positionErrorMeters: .005 });
    const generationMs = performance.now() - start;
    const latitude = (rectangle.north + rectangle.south) / 2, longitude = (rectangle.west + rectangle.east) / 2;
    const phi = latitude * RAD, lambda = longitude * RAD;
    const up = { x: Math.cos(phi) * Math.sin(lambda), y: Math.sin(phi), z: Math.cos(phi) * Math.cos(lambda) };
    const radial = identity.radius + relief.sampleHeight(latitude, longitude) + spec.clearance;
    const descriptor = field => { const bytes = new Uint8Array(mesh[field].buffer); return { file: spec.name + '-' + field + '.bin', bytes: bytes.length, sha256: hash(bytes) }; };
    cases.push({ name: spec.name, clearance: spec.clearance, rectangle, generationMs, anchor: mesh.anchor, generation: mesh.generation,
      fragments: mesh.fragments, leaves: mesh.leaves.length, insertedEdgeLeaves: mesh.boundaryVertexCounts.filter(n => n > 4).length,
      boundedPositionErrorMeters: mesh.boundedPositionErrorMeters, maxPackingErrorMeters: mesh.maxPackingErrorMeters,
      vertices: mesh.positions.length / 3, triangles: mesh.indices.length / 3, positions: descriptor('positions'), indices: descriptor('indices'),
      camera: { position: Object.fromEntries(['x', 'y', 'z'].map(k => [k, up[k] * radial])),
        right: { x: Math.cos(lambda), y: 0, z: -Math.sin(lambda) },
        up: { x: -Math.sin(phi) * Math.sin(lambda), y: Math.cos(phi), z: -Math.sin(phi) * Math.cos(lambda) },
        forward: Object.fromEntries(['x', 'y', 'z'].map(k => [k, -up[k]])), fov: 55 } });
    meshes.push(mesh);
  }
  return { fixture: { schema: 1, source, width: 512, height: 384, shaderSha256: hash(PLANET_MESH_SEED_WGSL), cases,
    gates: { minimumSampledHits: 32, minimumTotalHits: 1024, normalUnitTolerance: .002, p95RasterMs: 2, batches: 32, drawsPerBatch: 16, warmupBatches: 4 },
    limits: 'Joined local geometry component only, not GPU canonical field/root/material equivalence or whole-world/game FPS acceptance' }, meshes, relief };
}

export function analyzeConformingReliefGPU(report, expected) {
  const result = analyzePlanetMeshSeedReport(report, expected);
  const results = result.results.map((row, index) => {
    const spec = expected.fixture.cases[index], mesh = expected.meshes[index];
    let coverageMismatches = 0, depthMismatches = 0, maximumPackedDepthErrorMeters = 0;
    const packedDepthLimitMeters = .001;
    for (const [x, y, , , , distance] of report.cases[index].samples) {
      const ray = planetMeshSeedRayAt(spec.camera, x, y, expected.fixture.width, expected.fixture.height);
      const hit = planetMeshPackedTriangleDepth(mesh, spec.camera, ray, { allowMiss: true });
      if ((distance > 0) !== Boolean(hit)) coverageMismatches++;
      else if (hit) {
        const error = Math.abs(distance - hit.distance);
        maximumPackedDepthErrorMeters = Math.max(maximumPackedDepthErrorMeters, error);
        if (error > packedDepthLimitMeters) depthMismatches++;
      }
    }
    return { ...row, radialLimitMeters: .02, coverageMismatches, depthMismatches, maximumPackedDepthErrorMeters, packedDepthLimitMeters,
      pass: row.pass && row.maxRadialErrorMeters <= .02 && coverageMismatches === 0 && depthMismatches === 0 };
  });
  return { ...result, status: results.every(row => row.pass) ? 'PASS' : 'REJECT', results,
    scope: 'Conforming local raster versus CPU canonical scalar field, .02m radial limit in BOTH views; not GPU canonical field/root/material or full-frame FPS' };
}

export async function stageConformingReliefGPU(destination, options) {
  destination = resolve(destination);
  if (!destination.replaceAll('\\', '/').includes('/dist/tests/')) throw Error('Private existing-server dist/tests destination required');
  const expected = await buildConformingReliefGPUFixture(options);
  await mkdir(destination, { recursive: true });
  for (let i = 0; i < expected.meshes.length; i++) for (const field of ['positions', 'indices'])
    await writeFile(join(destination, expected.fixture.cases[i][field].file), new Uint8Array(expected.meshes[i][field].buffer));
  await writeFile(join(destination, 'planet-mesh-fixture.json'), JSON.stringify(expected.fixture, null, 2));
  for (const [from, to] of [['rhi/planet-mesh-seed-pass.mjs', 'planet-mesh-seed-pass.mjs'],
    ['shaders/webgpu/planet-mesh-seed.mjs', 'planet-mesh-seed.mjs'], ['tests/planet-mesh-seed-gpu.html', 'planet-mesh-seed-gpu.html']]) {
    let text = await readFile(join(ROOT, from), 'utf8');
    if (to === 'planet-mesh-seed-pass.mjs') text = text.replace('../shaders/webgpu/planet-mesh-seed.mjs', './planet-mesh-seed.mjs');
    await writeFile(join(destination, to), text);
  }
  return expected.fixture;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, assetRoot, path, ...extra] = process.argv.slice(2);
  if (!assetRoot || !path || extra.length) throw Error('Expected stage|analyze assetRoot destination|GPUreport');
  if (command === 'stage') console.log(JSON.stringify(await stageConformingReliefGPU(path, { assetRoot })));
  else if (command === 'analyze') {
    const result = analyzeConformingReliefGPU(JSON.parse(await readFile(resolve(path), 'utf8')), await buildConformingReliefGPUFixture({ assetRoot }));
    console.log(JSON.stringify(result, null, 2)); if (result.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Unknown conforming GPU fixture command');
}
