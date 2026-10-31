import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSourceAlignedPlanetMesh } from '../engine/terrain/source-aligned-planet-mesh.mjs';
import { PLANET_MESH_SEED_WGSL } from '../shaders/webgpu/planet-mesh-seed.mjs';
import { hash, loadPlanetMeshFixtureField, analyzePlanetMeshSeedReport } from './planet-mesh-seed-fixture.mjs';

const ROOT = resolve(import.meta.dirname, '..'), RAD = Math.PI / 180;
export async function buildSourceAlignedMeshCases(input) {
  const { relief, pointField, pointMetadata, source: originalSource } = input;
  const source = { ...originalSource, geometryMethod: 'source-aligned-error-fan-v1' };
  const lat = source.latitude * RAD, lon = source.longitude * RAD;
  const up = { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon) };
  const right = { x: Math.cos(lon), y: 0, z: -Math.sin(lon) };
  const north = { x: -Math.sin(lat) * Math.sin(lon), y: Math.cos(lat), z: -Math.sin(lat) * Math.cos(lon) };
  const [cx, cy] = pointField.coordinate(source.latitude, source.longitude).map(Math.floor);
  const cases = [], meshes = [], samples = pointField.copySamples();
  for (const spec of [{ name: 'near', halfCells: 1, clearance: 2, positionErrorMeters: .005, maxRadialError: .02 },
    { name: 'far', halfCells: 16, clearance: 1000, positionErrorMeters: .1, maxRadialError: .5 }]) {
    const n = spec.halfCells, rectangle = { x0: cx - n, y0: cy - n, x1: cx + n, y1: cy + n };
    // This proof applies only to the pure point field. Keep the entire mesh
    // strictly inside weight=1; no coarse parent or blend substitution.
    const margin = pointField.blendCells;
    if (rectangle.x0 <= margin || rectangle.y0 <= margin || rectangle.x1 >= pointField.width - 1 - margin
      || rectangle.y1 >= pointField.height - 1 - margin) throw Error('Source mesh fixture leaves pure-point support');
    for (const x of [rectangle.x0, rectangle.x1]) for (const y of [rectangle.y0, rectangle.y1]) {
      const latitude = pointMetadata.origin[1] + pointMetadata.step[1] * y;
      const longitude = pointMetadata.origin[0] + pointMetadata.step[0] * x;
      if (pointField.sample(latitude, longitude).weight !== 1) throw Error('Source mesh point-weight witness');
    }
    const start = performance.now();
    const mesh = createSourceAlignedPlanetMesh({ grid: { ...pointMetadata, samples }, rectangle,
      radius: source.radius, generation: source.packetSha256, positionErrorMeters: spec.positionErrorMeters, maxLeaves: 32768 });
    const generationMs = performance.now() - start, radial = source.radius + relief.sampleHeight(source.latitude, source.longitude) + spec.clearance;
    const positions = new Uint8Array(mesh.positions.buffer), indices = new Uint8Array(mesh.indices.buffer);
    meshes.push(mesh);
    cases.push({ ...spec, rectangle, anchor: mesh.anchor, generation: mesh.generation, generationMs,
      geometricErrorMeters: mesh.geometricErrorMeters, boundedPositionErrorMeters: mesh.boundedPositionErrorMeters,
      maxPackingErrorMeters: mesh.maxPackingErrorMeters, leaves: mesh.leaves.length,
      vertices: mesh.positions.length / 3, triangles: mesh.indices.length / 3,
      positions: { file: spec.name + '-positions.bin', bytes: positions.length, sha256: hash(positions) },
      indices: { file: spec.name + '-indices.bin', bytes: indices.length, sha256: hash(indices) },
      camera: { position: { x: up.x * radial, y: up.y * radial, z: up.z * radial }, right, up: north,
        forward: { x: -up.x, y: -up.y, z: -up.z }, fov: 55 } });
  }
  return { fixture: { schema: 1, source, width: 512, height: 384, shaderSha256: hash(PLANET_MESH_SEED_WGSL), cases,
    gates: { minimumSampledHits: 32, minimumTotalHits: 1024, normalUnitTolerance: .002,
      p95RasterMs: 2, batches: 32, drawsPerBatch: 16, warmupBatches: 4 },
    limits: 'Pure point support only; positional bound does not certify radial residual. Independent unchanged GPU radial gates required. Not global coverage, primary integration or FPS.' }, meshes, relief };
}
export async function stageSourceAlignedMesh(destination) {
  const expected = await buildSourceAlignedMeshCases(await loadPlanetMeshFixtureField());
  await mkdir(destination, { recursive: true });
  for (let i = 0; i < expected.meshes.length; i++) {
    for (const field of ['positions', 'indices']) {
      const data = expected.meshes[i][field];
      await writeFile(join(destination, expected.fixture.cases[i][field].file), new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
  }
  await writeFile(join(destination, 'planet-mesh-fixture.json'), JSON.stringify(expected.fixture, null, 2));
  for (const [from, to] of [['rhi/planet-mesh-seed-pass.mjs', 'planet-mesh-seed-pass.mjs'],
    ['shaders/webgpu/planet-mesh-seed.mjs', 'planet-mesh-seed.mjs'], ['tests/planet-mesh-seed-gpu.html', 'planet-mesh-seed-gpu.html']]) {
    let text = await readFile(join(ROOT, from), 'utf8');
    if (to === 'planet-mesh-seed-pass.mjs') text = text.replace('../shaders/webgpu/planet-mesh-seed.mjs', './planet-mesh-seed.mjs');
    await writeFile(join(destination, to), text);
  }
  return expected.fixture;
}
export async function analyzeSourceAlignedMesh(report) {
  return analyzePlanetMeshSeedReport(report, await buildSourceAlignedMeshCases(await loadPlanetMeshFixtureField()));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, path] = process.argv.slice(2);
  if (command === 'stage') console.log(JSON.stringify(await stageSourceAlignedMesh(resolve(path)), null, 2));
  else if (command === 'analyze') {
    const result = await analyzeSourceAlignedMesh(JSON.parse(await readFile(resolve(path), 'utf8')));
    console.log(JSON.stringify(result, null, 2)); if (result.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Usage: source-aligned-mesh-fixture.mjs stage <served-dir> | analyze <GPU-report>');
}
