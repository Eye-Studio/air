import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';
import { evaluateBernsteinPatch } from '../engine/terrain/bernstein-patch.mjs';
import { createPolynomialReliefFragmentMesh } from '../engine/terrain/polynomial-relief-fragment-mesh.mjs';

const [assetRoot, reportPath, ...extra] = process.argv.slice(2);
if (!assetRoot || !reportPath || extra.length) throw Error('Expected existing workspace asset root and new report.json');
const input = await loadPlanetMeshFixtureField({ assetRoot }), { relief, pointField, pointMetadata, source: identity } = input;
if (identity.pointSha256 !== '3a3b8151e85d1e36c5d697561a3c3e4ff6d8f14c9694a00a73562c6b78d352f6'
  || identity.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Automatic source data identity');
const provider = preparePolynomialReliefSource({ snapshot: snapshotMeshReliefSource(relief, { radius: identity.radius }), generation: identity.packetSha256 });
const geo = (x, y) => [pointMetadata.origin[0] + pointMetadata.step[0] * x, pointMetadata.origin[1] + pointMetadata.step[1] * y];
const domain = (x0, y0, x1, y1) => ({ west: geo(x0, y0)[0], east: geo(x1, y1)[0], south: geo(x1, y1)[1], north: geo(x0, y0)[1] });
const fine = relief.parentRelief.detail, westFine = fine.x * 5 - 180;
const fineKnot = westFine + (Math.floor((pointField.center[0] - westFine) * 60 + .5) - .5) / 60;
const pointX = (fineKnot - pointMetadata.origin[0]) / pointMetadata.step[0];
const fineFade = westFine + .5;
const domains = [
  { name: 'point-support-edge', rectangle: domain(-.5, 128.25, 2.5, 130.75) },
  { name: 'point-two-axis-fade', rectangle: domain(30.25, 30.25, 33.75, 33.75) },
  { name: 'fine-knot-inside-point', rectangle: domain(pointX - .75, 256.25, pointX + .75, 257.75) },
  { name: 'fine-parent-fade', rectangle: { west: fineFade - .01, east: fineFade + .01, south: 27.98, north: 28 } },
  { name: 'global-erp-knots', rectangle: { west: 10.05, east: 10.12, south: 10.05, north: 10.12 } },
  { name: 'global-longitude-seam', rectangle: { west: 179.9, east: 180.1, south: -.1, north: .1 } },
];
let modelFailures = 0, idealBoundFailures = 0, actualBoundFailures = 0, omittedPointFailures = 0, checks = 0, maxModelError = 0;
let rawActualBoundFailures = 0, maximumSourceNumericAllowanceMeters = 0;
const cases = [], mix = (a, b, t) => a + (b - a) * t;
const counterexamples = [];
const fragmentMeshes = [];
let meshChecks = 0, meshBoundFailures = 0;
const bilinear = (c, x, y) => mix(mix(c[0], c[1], x), mix(c[2], c[3], x), y);
for (const item of domains) {
  const result = provider.partition(item.rectangle);
  let area = 0, maximum = 0, wholePatchRejected = false, localBoundFailures = 0;
  try { provider.patch(item.rectangle); } catch (error) {
    if (!/knot/.test(error.message)) throw error;
    wholePatchRejected = true;
  }
  for (const f of result.fragments) {
    const r = f.rectangle; area += (r.east - r.west) * (r.north - r.south);
    maximumSourceNumericAllowanceMeters = Math.max(maximumSourceNumericAllowanceMeters, f.interpolation.sourceNumeric.allowanceMeters);
    for (let iy = 0; iy <= 8; iy++) for (let ix = 0; ix <= 8; ix++) {
      const u = ix / 8, v = iy / 8, lat = r.north + (r.south - r.north) * v, lon = r.west + (r.east - r.west) * u;
      const actual = relief.sampleHeight(lat, lon), predicted = evaluateBernsteinPatch(f.patch, u, v);
      const coarse = bilinear(f.interpolation.coarseCorners, u, v), parent = relief.parentRelief.sampleHeight(lat, lon);
      const error = Math.abs(actual - predicted);
      if (![actual, predicted, coarse, parent, error, f.interpolation.heightErrorMeters].every(Number.isFinite)) throw Error('Nonfinite automatic source proof sample');
      maximum = Math.max(maximum, error); maxModelError = Math.max(maxModelError, error);
      if (error > 1e-5) modelFailures++;
      if (Math.abs(predicted - coarse) > f.interpolation.idealHeightErrorMeters) idealBoundFailures++;
      if (Math.abs(actual - coarse) > f.interpolation.idealHeightErrorMeters) rawActualBoundFailures++;
      if (Math.abs(actual - coarse) > f.interpolation.heightErrorMeters) {
        actualBoundFailures++; localBoundFailures++;
        if (counterexamples.length < 12) counterexamples.push({ name: item.name, rectangle: r, u, v,
          actual, predicted, coarse, sampledResidualMeters: Math.abs(actual - coarse), boundMeters: f.interpolation.heightErrorMeters });
      }
      if (Math.abs(actual - parent) > 1e-5) omittedPointFailures++;
      checks++;
    }
    if (item.name === 'fine-knot-inside-point') {
      const mesh = createPolynomialReliefFragmentMesh(f, { positionErrorMeters: .005 });
      let maximum = 0;
      for (let at = 0; at < mesh.indices.length; at += 3) {
        const ids = Array.from(mesh.indices.subarray(at, at + 3));
        for (const w of [[1 / 3, 1 / 3, 1 / 3], [.2, .1, .7]]) {
          const uv = [0, 1].map(k => ids.reduce((n, id, i) => n + w[i] * mesh.sourceCoordinates[id * 2 + k] / 2, 0));
          const lon = r.west + (r.east - r.west) * uv[0], lat = r.north + (r.south - r.north) * uv[1];
          const height = identity.radius + relief.sampleHeight(lat, lon), phi = lat * Math.PI / 180, lambda = lon * Math.PI / 180;
          const expected = [height * Math.cos(phi) * Math.sin(lambda), height * Math.sin(phi), height * Math.cos(phi) * Math.cos(lambda)];
          const packed = ['x', 'y', 'z'].map((axis, k) => mesh.anchor[axis] + ids.reduce((n, id, i) => n + w[i] * mesh.positions[id * 3 + k], 0));
          const error = Math.hypot(...packed.map((n, i) => n - expected[i]));
          if (![...expected, ...packed, error, mesh.boundedPositionErrorMeters].every(Number.isFinite)) throw Error('Nonfinite automatic fragment mesh proof');
          maximum = Math.max(maximum, error); meshChecks++;
          if (error > mesh.boundedPositionErrorMeters) meshBoundFailures++;
        }
      }
      fragmentMeshes.push({ rectangle: r, triangles: mesh.indices.length / 3, sourceHeightAllowanceMeters: mesh.sourceHeightAllowanceMeters,
        boundedPositionErrorMeters: mesh.boundedPositionErrorMeters, maxSampledPositionErrorMeters: maximum });
    }
  }
  const requestedArea = (item.rectangle.east - item.rectangle.west) * (item.rectangle.north - item.rectangle.south);
  if (Math.abs(area - requestedArea) > 1e-12 * Math.max(1, requestedArea)) throw Error('Automatic source partition lost or duplicated coverage');
  cases.push({ ...item, fragments: result.fragments.length, longitudeKnots: result.knots.longitude.length,
    latitudeKnots: result.knots.latitude.length, maxModelErrorMeters: maximum, area, wholePatchRejected, actualBoundFailures: localBoundFailures });
}
let fullPointBudgetRejected = false;
try { provider.partition(domain(0, 0, pointField.width - 1, pointField.height - 1)); } catch (error) {
  if (!/fragment budget/.test(error.message)) throw error;
  fullPointBudgetRejected = true;
}
const modelStatus = modelFailures === 0 && idealBoundFailures === 0 && omittedPointFailures > 0 && fullPointBudgetRejected ? 'PASS' : 'FAIL';
const status = modelStatus === 'PASS' && actualBoundFailures === 0 && fragmentMeshes.length === 4 && meshChecks > 0 && meshBoundFailures === 0 ? 'PASS' : 'FAIL';
const report = { schema: 1, status, modelStatus, identity, numericPolicy: provider.numericPolicy, cases, checks,
  rawActualBoundFailures, maximumSourceNumericAllowanceMeters, modelLimitMeters: 1e-5, maxModelErrorMeters: maxModelError,
  fragmentMeshes, meshChecks, meshBoundFailures,
  modelFailures, idealBoundFailures, actualBoundFailures, counterexamples, omittedPointFailures, fullPointBudgetRejected,
  gpuAdmitted: false, arithmeticCertified: false,
  scope: 'Automatic local geographic source-knot partition/model; not inter-fragment geometry/GPU/world/FPS acceptance' };
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
if (status !== 'PASS') process.exitCode = 1;
