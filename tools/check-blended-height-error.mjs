import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadGlobalRelief } from '../engine/terrain/planet-relief-stream.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief } from '../engine/terrain/point-relief.mjs';
import { createBilinearHeightPatch, composeSmoothstepHeightPatch, boundHeightPatchInterpolation } from '../engine/terrain/blended-height-error.mjs';
import { evaluateBernsteinPatch } from '../engine/terrain/bernstein-patch.mjs';
import { createPolynomialPlanetMesh } from '../engine/terrain/source-aligned-planet-mesh.mjs';
import { buildSourceAlignedMeshCases } from './source-aligned-mesh-fixture.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const [assetDirectory, reportPath, mode = 'height', ...extra] = process.argv.slice(2);
if (!assetDirectory || !reportPath || extra.length || !['height', 'mesh'].includes(mode)) throw Error('Expected existing workspace asset root and new report.json [height/mesh]');
const root = resolve(assetDirectory), radius = 6371000;
const parent = await loadGlobalRelief({ radius, detail: { lat: 27.9881, lon: 86.925 }, fetch: async url => {
  if (!url.startsWith('/assets/world/terrain/global/') || url.includes('..')) throw Error('Unexpected source request');
  return new Response(await readFile(resolve(root, '.' + url)));
} });
const base = join(root, 'assets/world/terrain/copernicus-dem-30m/regions/16/4270/992');
const metadata = JSON.parse(await readFile(base + '.json', 'utf8')), bytes = await readFile(base + '.bin');
if (bytes.length !== metadata.bytes || hash(bytes) !== metadata.sha256
  || metadata.sha256 !== '3a3b8151e85d1e36c5d697561a3c3e4ff6d8f14c9694a00a73562c6b78d352f6') throw Error('Actual point source integrity');
const field = createPointHeightField(bytes, metadata), relief = createPointRelief(parent.relief, field, { radius });
const packet = relief.gpuPacket(radius), packetHash = hash(new Uint8Array(packet.buffer));
if (packetHash !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Actual composed packet identity');
const fine = parent.relief.detail;
if (!fine || fine.size !== 602 || fine.blendDegrees !== .5) throw Error('Expected fine parent source');
const samples = field.copySamples();
const weight = (i, size) => i + 1 <= field.blendCells ? { start: i / field.blendCells, end: (i + 1) / field.blendCells }
  : i >= size - 1 - field.blendCells ? { start: (size - 1 - i) / field.blendCells, end: (size - 2 - i) / field.blendCells } : 1;
const geographic = (x, y) => [metadata.origin[1] + metadata.step[1] * y, metadata.origin[0] + metadata.step[0] * x];
const fineCoordinate = ([lat, lon]) => {
  const east = ((lon + 180 - fine.x * 5) % 360 + 360) % 360, south = 90 - fine.y * 5 - lat;
  if (east < .5 || east > 9.5 || south < .5 || south > 9.5) throw Error('Fixture leaves pure fine-parent support');
  return [east * 60 + .5, south * 60 + .5];
};
const mix = (a, b, t) => a + (b - a) * t;
const interpolate = (c, x, y) => mix(mix(c[0], c[1], x), mix(c[2], c[3], x), y);
const fragments = [];
const meshes = [];
let meshChecks = 0, meshBoundFailures = 0;
let skippedParentKnots = 0, modelFailures = 0, boundFailures = 0, pointOnlyFailures = 0, cornerOnlyFailures = 0, checks = 0;
let maxModelError = 0, maxResidual = 0;
const MODEL_LIMIT = 1e-5;
for (const y of [0, 7, 15, 31, 64, 128, 256, 384, 480, 495, 511]) {
  for (const x of [0, 1, 7, 15, 23, 31, 480, 487, 495, 503, 510, 511]) {
    const corners = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]];
    const coordinates = corners.map(p => geographic(...p)), parentCells = coordinates.map(p => fineCoordinate(p).map(Math.floor));
    if (parentCells.some(p => p[0] !== parentCells[0][0] || p[1] !== parentCells[0][1])) { skippedParentKnots++; continue; }
    const parentCorners = coordinates.map(([lat, lon]) => parent.relief.sampleHeight(lat, lon));
    const detailCorners = corners.map(([i, j]) => samples[j * field.width + i]);
    const patch = composeSmoothstepHeightPatch({ parent: createBilinearHeightPatch(parentCorners),
      detail: createBilinearHeightPatch(detailCorners), weightX: weight(x, field.width), weightY: weight(y, field.height) });
    const bound = boundHeightPatchInterpolation(patch);
    let residual = 0, modelError = 0;
    for (let iy = 0; iy <= 16; iy++) for (let ix = 0; ix <= 16; ix++) {
      const u = ix / 16, v = iy / 16, [lat, lon] = geographic(x + u, y + v);
      const actual = relief.sampleHeight(lat, lon), predicted = evaluateBernsteinPatch(patch, u, v);
      const difference = Math.abs(actual - predicted), error = Math.abs(actual - interpolate(bound.coarseCorners, u, v));
      if (![actual, predicted, difference, error, bound.heightErrorMeters].every(Number.isFinite)) throw Error('Nonfinite height error sample');
      maxModelError = Math.max(maxModelError, difference); modelError = Math.max(modelError, difference);
      maxResidual = Math.max(maxResidual, error); residual = Math.max(residual, error);
      if (difference > MODEL_LIMIT) modelFailures++;
      if (error > bound.heightErrorMeters) boundFailures++;
      if (Math.abs(actual - interpolate(detailCorners, u, v)) > MODEL_LIMIT) pointOnlyFailures++;
      if (error > MODEL_LIMIT) cornerOnlyFailures++;
      checks++;
    }
    fragments.push({ x, y, parentCell: parentCells[0], degree: [patch.degreeX, patch.degreeY],
      heightRangeMeters: bound.maximumHeight - bound.minimumHeight, heightErrorMeters: bound.heightErrorMeters,
      maxSampledResidualMeters: residual, maxModelErrorMeters: modelError });
    if (mode === 'mesh' && ['0/0', '31/31', '480/495', '511/511'].includes(x + '/' + y)) {
      const mesh = createPolynomialPlanetMesh({ patch, longitudeDegrees: [coordinates[0][1], coordinates[1][1]],
        latitudeDegrees: [coordinates[0][0], coordinates[2][0]], radius, generation: packetHash, positionErrorMeters: .005 });
      let maximum = 0;
      for (let t = 0; t < mesh.indices.length; t += 3) {
        const ids = Array.from(mesh.indices.subarray(t, t + 3));
        for (const weights of [[1 / 3, 1 / 3, 1 / 3], [.1, .7, .2]]) {
          const uv = [0, 1].map(k => ids.reduce((n, id, i) => n + weights[i] * mesh.sourceCoordinates[id * 2 + k] / 2, 0));
          const [lat, lon] = geographic(x + uv[0], y + uv[1]), r = radius + relief.sampleHeight(lat, lon);
          const phi = lat * Math.PI / 180, lambda = lon * Math.PI / 180;
          const actual = [r * Math.cos(phi) * Math.sin(lambda), r * Math.sin(phi), r * Math.cos(phi) * Math.cos(lambda)];
          const packed = ['x', 'y', 'z'].map((axis, k) => mesh.anchor[axis] + ids.reduce((n, id, i) => n + weights[i] * mesh.positions[id * 3 + k], 0));
          const error = Math.hypot(...packed.map((n, k) => n - actual[k]));
          if (![...actual, ...packed, error, mesh.boundedPositionErrorMeters].every(Number.isFinite)) throw Error('Nonfinite mesh error sample');
          maximum = Math.max(maximum, error); meshChecks++;
          if (error > mesh.boundedPositionErrorMeters) meshBoundFailures++;
        }
      }
      meshes.push({ x, y, leaves: mesh.leaves.length, triangles: mesh.indices.length / 3,
        boundedPositionErrorMeters: mesh.boundedPositionErrorMeters, maxSampledPositionErrorMeters: maximum,
        positionsSHA256: hash(new Uint8Array(mesh.positions.buffer)), indicesSHA256: hash(new Uint8Array(mesh.indices.buffer)) });
    }
  }
}
let legacyMeshRegression = null;
if (mode === 'mesh') {
  const expected = JSON.parse(await readFile(new URL('../docs/evidence/source-aligned-mesh-2026-11-01/served/planet-mesh-fixture.json', import.meta.url), 'utf8'));
  const rebuilt = await buildSourceAlignedMeshCases({ relief, pointField: field, pointMetadata: metadata,
    source: { radius, latitude: 27.9881, longitude: 86.925, pointSha256: metadata.sha256, packetSha256: packetHash,
      packetVersion: packet[0], verticalCrs: 3855 } });
  legacyMeshRegression = rebuilt.fixture.cases.map((c, i) => ({ name: c.name,
    positionsExact: c.positions.sha256 === expected.cases[i].positions.sha256,
    indicesExact: c.indices.sha256 === expected.cases[i].indices.sha256 }));
}
const status = fragments.length >= 32 && modelFailures === 0 && boundFailures === 0 && pointOnlyFailures > 0 && cornerOnlyFailures > 0
  && (mode === 'height' || meshes.length === 4 && meshChecks > 0 && meshBoundFailures === 0) ? 'PASS' : 'FAIL';
const finalStatus = status === 'PASS' && (legacyMeshRegression === null || legacyMeshRegression.every(c => c.positionsExact && c.indicesExact)) ? 'PASS' : 'FAIL';
const report = { schema: 1, status: finalStatus, legacyMeshRegression, source: { pointSHA256: metadata.sha256, packetSHA256: packetHash, radius,
  profile: 'Actual v3 ETOPO/fine parent +point; fragments stay within one fine cell with fine weight=1', fine, metadata },
  mode, fragments, meshes, meshChecks, meshBoundFailures, skippedParentKnots, checks, modelLimitMeters: MODEL_LIMIT, maxModelErrorMeters: maxModelError,
  maxSampledResidualMeters: maxResidual, modelFailures, boundFailures, pointOnlyFailures, cornerOnlyFailures,
  gpuAdmitted: false, arithmeticCertified: false,
  scope: 'CPU polynomial blend fragments including point fade bands; not full world/poles/seams/camera moat or GPU/FPS acceptance' };
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ ...report, fragments: fragments.length, source: report.source.profile }));
if (finalStatus !== 'PASS') process.exitCode = 1;
