import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { decodeGlobalRelief, globalReliefHeightRange } from '../engine/terrain/global-relief.mjs';
import { checkRadialMeshCoverage } from '../engine/render/radial-mesh-coverage.mjs';
import { radialMeshEnvelope } from '../engine/render/radial-mesh-envelope.mjs';
import * as f from '../engine/world/f64-reference-interval.mjs';

test('CPU bound replays against the real DEM and previously uploaded F32 mesh', () => {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const archive = readFileSync(new URL('../docs/evidence/planet-overview-lod-20261113/cpu.zip', import.meta.url));
  assert.equal(sha(archive), '31fa08a8fa262b43e286346889017c62475aba09571ef5fe01a5239011171485');
  const evidence = unzipSync(archive), report = JSON.parse(Buffer.from(evidence['report.json']));
  const normalized = b => Buffer.from(b).toString().replaceAll('\r\n', '\n');
  for (const [name, path] of Object.entries({ 'source-envelope.mjs': 'engine/render/radial-mesh-envelope.mjs',
    'source-coverage.mjs': 'engine/render/radial-mesh-coverage.mjs', 'source-lod.mjs': 'engine/world/planet-overview-lod.mjs',
    'source-projection.mjs': 'engine/render/geometry-screen-lod.mjs' }))
    assert.equal(normalized(evidence[name]), normalized(readFileSync(new URL('../' + path, import.meta.url))));
  const gpuZip = readFileSync(new URL('../docs/evidence/planet-overview-query-20261113/gpu.zip', import.meta.url));
  assert.equal(sha(gpuZip), '2724e90ac9e01690df47fcea0cad81fce108a315675e4fce7eb968f12dcdc09f');
  const gpu = unzipSync(gpuZip), array = (name, Type) => { const b = gpu[name]; return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
  const mesh = { positions: array('overview-prepared-positions.bin', Float32Array), indices: array('overview-prepared-indices.bin', Uint32Array) };
  const coverage = checkRadialMeshCoverage(mesh), envelope = radialMeshEnvelope(mesh, { metersPerUnit: 1000 });
  assert.equal(coverage.certified, true); assert.equal(coverage.counts.checkedLinks, 8066);
  const source = readFileSync(new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url));
  assert.equal(sha(source), report.sourceSHA256);
  const heights = globalReliefHeightRange(decodeGlobalRelief(source), { south: -90, north: 90, west: -180, longitudeSpan: 360, maxSupportCells: 1 });
  assert.deepEqual(heights, report.heights);
  const radial = f.add(f.interval(6371000, 6371000), f.interval(heights.minimum, heights.maximum));
  const error = Math.max(f.sub(f.interval(radial.max, radial.max), f.interval(envelope.lowerRadiusMeters, envelope.lowerRadiusMeters)).max,
    f.sub(f.interval(envelope.upperRadiusMeters, envelope.upperRadiusMeters), f.interval(radial.min, radial.min)).max);
  assert.ok(Math.abs(error - report.errorBoundMeters) < 1e-6, 'Replay tolerance, not a shader bound');
  assert.equal(report.errorCertified, true); assert.equal(report.sourceModel, 'owned-global-relief-cpu-radial');
  assert.equal(report.cases[0].result.referenceRequired, true);
  assert.equal(report.cases[1].result.selectedId, 'planet-overview');
});
