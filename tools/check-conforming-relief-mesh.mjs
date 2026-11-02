import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';
import { createConformingReliefMesh } from '../engine/terrain/conforming-relief-mesh.mjs';

const [assetRoot, reportPath, ...extra] = process.argv.slice(2);
if (!assetRoot || !reportPath || extra.length) throw Error('Expected existing asset root and new report path');
const { relief, pointMetadata: meta, source: identity } = await loadPlanetMeshFixtureField({ assetRoot });
if (identity.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da'
  || identity.pointSha256 !== '3a3b8151e85d1e36c5d697561a3c3e4ff6d8f14c9694a00a73562c6b78d352f6') throw Error('Unexpected real terrain identity');
const source = preparePolynomialReliefSource({ snapshot: snapshotMeshReliefSource(relief, { radius: identity.radius }), generation: identity.packetSha256 });
const domain = (x0, y0, x1, y1) => ({ west: meta.origin[0] + meta.step[0] * x0, east: meta.origin[0] + meta.step[0] * x1,
  south: meta.origin[1] + meta.step[1] * y1, north: meta.origin[1] + meta.step[1] * y0 });
const cases = [];
for (const [name, rectangle] of [
  ['support-edge', domain(-.5, 128.25, 2.5, 130.75)],
  ['two-axis-fade', domain(30.25, 30.25, 33.75, 33.75)],
  ['interior-source-knots', domain(255.25, 255.25, 258.75, 258.75)],
]) {
  const mesh = createConformingReliefMesh({ source, rectangle, positionErrorMeters: .005 });
  const xy = mesh.geographicCoordinates, edges = new Map();
  let maximumErrorMeters = 0, checks = 0, area = 0, unpairedOuterEdges = 0;
  for (let at = 0; at < mesh.indices.length; at += 3) {
    const ids = Array.from(mesh.indices.subarray(at, at + 3));
    const [a, b, c] = ids;
    const signed = ((xy[b * 2] - xy[a * 2]) * (xy[c * 2 + 1] - xy[a * 2 + 1])
      - (xy[b * 2 + 1] - xy[a * 2 + 1]) * (xy[c * 2] - xy[a * 2])) / 2;
    if (!(signed > 0)) throw Error('Nonpositive parameter triangle');
    area += signed;
    for (let j = 0; j < 3; j++) {
      const a = ids[j], b = ids[(j + 1) % 3], key = Math.min(a, b) + ':' + Math.max(a, b);
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push([a, b]);
    }
    for (const weights of [[1 / 3, 1 / 3, 1 / 3], [.1, .2, .7]]) {
      const lon = ids.reduce((s, id, i) => s + weights[i] * xy[id * 2], 0);
      const lat = ids.reduce((s, id, i) => s + weights[i] * xy[id * 2 + 1], 0);
      const r = identity.radius + relief.sampleHeight(lat, lon), phi = lat * Math.PI / 180;
      const lambda = (lon - mesh.longitudeShiftDegrees) * Math.PI / 180;
      const expected = [r * Math.cos(phi) * Math.sin(lambda), r * Math.sin(phi), r * Math.cos(phi) * Math.cos(lambda)];
      const actual = ['x', 'y', 'z'].map((axis, k) => mesh.anchor[axis] + ids.reduce((s, id, i) => s + weights[i] * mesh.positions[id * 3 + k], 0));
      const error = Math.hypot(...actual.map((n, k) => n - expected[k]));
      if (!Number.isFinite(error) || error > mesh.leaves[mesh.triangleOwners[at / 3]].boundedPositionErrorMeters) throw Error('Real source positional bound violated');
      maximumErrorMeters = Math.max(maximumErrorMeters, error); checks++;
    }
  }
  for (const edge of edges.values()) {
    if (edge.length === 2) {
      if (edge[0][0] !== edge[1][1] || edge[0][1] !== edge[1][0]) throw Error('Internal winding mismatch');
    } else {
      if (edge.length !== 1) throw Error('Nonmanifold edge');
      const [a, b] = edge[0];
      const outer = [rectangle.west, rectangle.east].some(v => xy[a * 2] === v && xy[b * 2] === v)
        || [rectangle.south, rectangle.north].some(v => xy[a * 2 + 1] === v && xy[b * 2 + 1] === v);
      if (!outer) throw Error('Internal crack/T junction');
      unpairedOuterEdges++;
    }
  }
  const expectedArea = (rectangle.east - rectangle.west) * (rectangle.north - rectangle.south);
  if (Math.abs(area - expectedArea) > expectedArea * 1e-9) throw Error('Coverage mismatch');
  cases.push({ name, rectangle, fragments: mesh.fragments, leaves: mesh.leaves.length, vertices: mesh.positions.length / 3,
    triangles: mesh.indices.length / 3, insertedEdgeLeaves: mesh.boundaryVertexCounts.filter(n => n > 4).length,
    checks, maximumErrorMeters, boundedPositionErrorMeters: mesh.boundedPositionErrorMeters, unpairedOuterEdges, payloadBytes: mesh.payloadBytes });
}
const report = { status: 'PASS', identity, cases, positionErrorMeters: .005, gpuAdmitted: false,
  arithmeticCertified: false, scope: 'Real CPU-authored local patches only; no global rendering, GPU correspondence or FPS acceptance' };
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
