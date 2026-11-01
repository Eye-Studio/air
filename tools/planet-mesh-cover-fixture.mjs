import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { hash, loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';
import { createPlanetMeshSeedWGSL } from '../shaders/webgpu/planet-mesh-seed.mjs';
import { packPlanetSeedFrame } from '../rhi/planet-mesh-seed-pass.mjs';
import { meshTriangleReference } from './planet-mesh-ray-fixture.mjs';
const ROOT = resolve(import.meta.dirname, '..');
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

// Diagnostic fixed-subpixel raster model, NOT a replacement for the exact-ray
// oracle or an acceptance waiver. Eight fractional bits is one explicit
// hypothesis; no search/tuning across precisions is performed by the analyzer.
export function createRasterDepthReference(parts, frame, width, height) {
  const projected = parts.map(part => {
    const out = new Float64Array(part.positions.length);
    for (let i = 0; i < out.length; i += 3) {
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) { x += part.positions[i + k] * frame[4 + k]; y += part.positions[i + k] * frame[8 + k]; z += part.positions[i + k] * frame[12 + k]; }
      out[i] = Math.round((width / 2 + x / (z * frame[15]) * height) * 256) / 256;
      out[i + 1] = Math.round((height / 2 - y / (z * frame[15]) * height) * 256) / 256;
      out[i + 2] = z > frame[18] ? 1 / z : -1;
    }
    return { positions: out, indices: part.indices };
  });
  return (x, y) => {
    let bestZ = Infinity;
    const px = x + .5, py = y + .5;
    for (const part of projected) for (let i = 0; i < part.indices.length; i += 3) {
      const p = part.positions, a = part.indices[i] * 3, b = part.indices[i + 1] * 3, c = part.indices[i + 2] * 3;
      if (p[a + 2] < 0 || p[b + 2] < 0 || p[c + 2] < 0) continue;
      const den = (p[b + 1] - p[c + 1]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 1] - p[c + 1]);
      if (!den) continue;
      const u = ((p[b + 1] - p[c + 1]) * (px - p[c]) + (p[c] - p[b]) * (py - p[c + 1])) / den;
      const v = ((p[c + 1] - p[a + 1]) * (px - p[c]) + (p[a] - p[c]) * (py - p[c + 1])) / den, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      bestZ = Math.min(bestZ, 1 / (u * p[a + 2] + v * p[b + 2] + w * p[c + 2]));
    }
    const u = (px - width / 2) / height * frame[15], v = (py - height / 2) / height * frame[15];
    return bestZ * Math.hypot(u, v, 1);
  };
}

export async function buildPlanetMeshCoverFixture() {
  const input = await loadPlanetMeshFixtureField(), { source, relief } = input;
  const scope = { window: {} }; vm.runInNewContext(await readFile(join(ROOT, 'engine/world/terrain-cell.js'), 'utf8'), scope);
  const address = scope.window.EngineTerrainCell.at(source.latitude, source.longitude, { radius: source.radius, cellMeters: 2 * source.radius / 2 ** 16 });
  const start = performance.now(), cover = createPlanetMeshCover({ generation: source.packetSha256, radius: source.radius,
    relief, cells: 16, refine: [{ face: address.face, level: address.level, x: address.x, y: address.y }], maxLeaves: 512 });
  const cookMs = performance.now() - start, buffers = new Map();
  function descriptor(file, array) { const value = bytes(array); buffers.set(file, value); return { file, bytes: value.length, sha256: hash(value) }; }
  const meshes = cover.meshes.map((mesh, i) => ({ cell: mesh.cell, anchor: mesh.anchor, generation: mesh.generation,
    maxPackingErrorMeters: mesh.maxPackingErrorMeters, maxBodySplitErrorMeters: mesh.maxBodySplitErrorMeters,
    positions: descriptor(i + '-positions.bin', mesh.positions), indices: descriptor(i + '-indices.bin', mesh.indices),
    bodyHigh: descriptor(i + '-high.bin', mesh.bodyHigh), bodyLow: descriptor(i + '-low.bin', mesh.bodyLow) }));
  const lat = source.latitude * Math.PI / 180, lon = source.longitude * Math.PI / 180;
  const up = { x: Math.cos(lat) * Math.sin(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.cos(lon) };
  const right = { x: Math.cos(lon), y: 0, z: -Math.sin(lon) };
  const north = { x: -Math.sin(lat) * Math.sin(lon), y: Math.cos(lat), z: -Math.sin(lat) * Math.cos(lon) };
  const cases = [{ name: 'whole-globe', radial: source.radius * 4, distanceTolerance: 20 },
    { name: 'point-detail', radial: source.radius + relief.sampleHeight(source.latitude, source.longitude) + 10, distanceTolerance: .02 }]
    .map(spec => ({ ...spec, camera: { position: { x: up.x * spec.radial, y: up.y * spec.radial, z: up.z * spec.radial },
      right, up: north, forward: { x: -up.x, y: -up.y, z: -up.z }, fov: 55 } }));
  const fixture = { schema: 1, source, width: 192, height: 144, shaderSha256: hash(createPlanetMeshSeedWGSL({ bodySplit: true })),
    generation: cover.generation, cells: 16, payloadBytes: cover.payloadBytes, triangles: cover.meshes.reduce((sum, m) => sum + m.indices.length / 3, 0),
    plan: cover.plan, meshes, cases,
    limits: 'Complete mesh topology and split-coordinate raster only. Not terrain approximation, primary admission, shader frame cost or game FPS.' };
  return { fixture, cover, buffers, cookMs };
}

export function analyzePlanetMeshCoverReport(report, expected) {
  const { fixture, cover } = expected, errors = [], rows = [];
  if (report?.schema !== 1 || report?.status !== 'GPU_COMPLETE' || report?.phase !== 'disposed'
    || !Array.isArray(report?.errors) || report.errors.length !== 0
    || report?.fixtureSha256 !== hash(JSON.stringify(fixture, null, 2)) || report?.shaderSha256 !== fixture.shaderSha256
    || !Array.isArray(report?.cases) || report.cases.length !== fixture.cases.length || report?.uploadedMeshes !== fixture.meshes.length) errors.push('identity/completion/disposal');
  for (let c = 0; c < fixture.cases.length; c++) {
    const spec = fixture.cases[c], row = report?.cases?.[c];
    if (row?.name !== spec.name || row?.nonfinite !== 0 || !Number.isInteger(row?.totalHits)
      || !(row.totalHits > 1000 && row.totalHits <= fixture.width * fixture.height) || row?.omittedDrawHits !== 0
      || row?.omittedEncoderNonfinite !== fixture.width * fixture.height || !Array.isArray(row?.samples) || row.samples.length !== 48
      || !row.samples.every(sample => Array.isArray(sample) && sample.length === 6)
      || typeof row.fullReadbackSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.fullReadbackSha256)) {
      errors.push(spec.name + ' output/controls'); continue;
    }
    const frame = packPlanetSeedFrame({ anchor: { x: 0, y: 0, z: 0 }, camera: spec.camera,
      viewport: { x: 0, y: 0, width: fixture.width, height: fixture.height }, bodySplit: true });
    const parts = cover.meshes.map(mesh => {
      const p = new Float32Array(mesh.positions.length);
      for (let i = 0; i < p.length; i++) p[i] = Math.fround(Math.fround(mesh.bodyHigh[i] - frame[i % 3])
        + Math.fround(mesh.bodyLow[i] - frame[20 + i % 3]));
      return { positions: p, indices: mesh.indices };
    });
    const rasterReference = createRasterDepthReference(parts, frame, fixture.width, fixture.height);
    let sampledHits = 0, maxDistanceError = 0, maxRasterModelError = 0, minimumNormalDot = 1; const worst = [];
    for (let s = 0; s < row.samples.length; s++) {
      const [x, y, nx, ny, nz, depth] = row.samples[s];
      const expectedX = 12 + (s % 8) * 24, expectedY = 12 + Math.floor(s / 8) * 24;
      if (x !== expectedX || y !== expectedY || ![nx, ny, nz, depth].every(Number.isFinite)) { errors.push(spec.name + ' sample identity'); continue; }
      const u = (x + .5 - fixture.width / 2) / fixture.height * frame[15], v = -(y + .5 - fixture.height / 2) / fixture.height * frame[15];
      const d = [0, 1, 2].map(k => frame[12 + k] + u * frame[4 + k] + v * frame[8 + k]);
      const length = Math.hypot(...d), direction = d.map(v => v / length);
      let best = 1e10, winner;
      for (const part of parts) {
        const hit = meshTriangleReference(part.positions, part.indices, [0, 0, 0, best, ...direction]);
        if (hit[0] > 0) { best = hit[0]; winner = { part, triangle: hit[3] }; }
      }
      if (best === 1e10) { if (depth > 0) errors.push(spec.name + ' false hit'); continue; }
      sampledHits++; maxDistanceError = Math.max(maxDistanceError, Math.abs(depth - best));
      const raster = rasterReference(x, y); maxRasterModelError = Math.max(maxRasterModelError, Math.abs(depth - raster));
      const p = winner.part.positions, ix = winner.part.indices, at = winner.triangle * 3;
      const a = ix[at] * 3, b = ix[at + 1] * 3, q = ix[at + 2] * 3;
      const e = [0, 1, 2].map(k => p[b + k] - p[a + k]), f = [0, 1, 2].map(k => p[q + k] - p[a + k]);
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      const normalDot = (nx * n[0] + ny * n[1] + nz * n[2]) / Math.hypot(...n); minimumNormalDot = Math.min(minimumNormalDot, normalDot);
      if (normalDot < .99) errors.push(spec.name + ' normal orientation');
      worst.push({ x, y, depth, expected: best, difference: depth - best, rasterModel: raster,
        rasterModelDifference: depth - raster, normalLength: Math.hypot(nx, ny, nz) });
      if (!(depth > 0) || Math.abs(depth - best) > spec.distanceTolerance || Math.abs(Math.hypot(nx, ny, nz) - 1) > .002) errors.push(spec.name + ' depth/normal');
    }
    if (!sampledHits) errors.push(spec.name + ' no sampled hits');
    rows.push({ name: spec.name, sampledHits, totalHits: row.totalHits, maxDistanceError, maxRasterModelError, minimumNormalDot,
      worst: worst.sort((a,b) => Math.abs(b.difference) - Math.abs(a.difference)).slice(0, 3) });
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors, rows, meshes: cover.meshes.length,
    triangles: fixture.triangles, payloadBytes: cover.payloadBytes, cookMs: expected.cookMs, limits: fixture.limits };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, path] = process.argv.slice(2), expected = await buildPlanetMeshCoverFixture();
  if (command === 'stage') {
    await mkdir(path, { recursive: true });
    for (const [file, value] of expected.buffers) await writeFile(join(path, file), value);
    await writeFile(join(path, 'fixture.json'), JSON.stringify(expected.fixture, null, 2));
    for (const [from, to] of [['rhi/planet-mesh-seed-pass.mjs', 'planet-mesh-seed-pass.mjs'],
      ['shaders/webgpu/planet-mesh-seed.mjs', 'planet-mesh-seed.mjs'], ['tests/planet-mesh-cover-gpu.html', 'planet-mesh-cover-gpu.html']]) {
      let text = await readFile(join(ROOT, from), 'utf8');
      if (to === 'planet-mesh-seed-pass.mjs') text = text.replace('../shaders/webgpu/planet-mesh-seed.mjs', './planet-mesh-seed.mjs');
      await writeFile(join(path, to), text);
    }
    console.log(JSON.stringify({ meshes: expected.cover.meshes.length, triangles: expected.fixture.triangles,
      payloadBytes: expected.cover.payloadBytes, cookMs: expected.cookMs, source: expected.fixture.source }));
  } else if (command === 'analyze') {
    const analysis = analyzePlanetMeshCoverReport(JSON.parse(await readFile(path, 'utf8')), expected);
    console.log(JSON.stringify(analysis, null, 2)); if (analysis.status !== 'PASS') process.exitCode = 1;
  } else throw Error('Usage: planet-mesh-cover-fixture.mjs stage <existing-HTTPS-dir> | analyze <report>');
}
