import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildCurrentEarthSurfaceFixture } from '../tools/helpers/current-earth-surface-fixture.mjs';
import { buildCurrentEarthSurfaceProgram, summarizeCurrentEarthSurfaceResults } from '../tools/current-earth-surface-gpu.mjs';

const fixture = await buildCurrentEarthSurfaceFixture();
test('current Earth surface uses one freshly loaded field for mesh, house and body packet', () => {
  assert.equal(fixture.metadata.rays.length, 778);
  assert.equal(fixture.metadata.receivers.length, 5);
  assert.equal(fixture.metadata.grid.halfExtent, 512);
  assert.equal(fixture.metadata.grid.spacing, fixture.metadata.pointDetail ? 4 : 16);
  assert.equal(fixture.terrain[1], 1);
  assert.ok(fixture.relief[9] > 16, 'Actual fine payload follows overview');
  if (!fixture.metadata.pointDetail) {
    assert.equal(fixture.relief.length, fixture.relief[9] + fixture.relief[10] ** 2);
  }
  for (const receiver of fixture.metadata.receivers) {
    assert.ok(Math.abs(receiver.residentClearance - receiver.authoredPosition[1]) < 1e-8);
    assert.deepEqual(receiver.position, receiver.worldPosition.map((v, i) => v - fixture.metadata.origin[i]));
  }
  assert.equal(fixture.frame[59], Math.fround(fixture.metadata.cameraHeight));
  assert.notEqual(fixture.frame[59], 370, 'Never transplant the old camera reference');
  for (let i = 0; i < 3; i++) {
    assert.equal(fixture.frame[56 + i], Math.fround(fixture.metadata.bodyCenter[i] - fixture.metadata.origin[i]));
    assert.equal(fixture.frame[60 + i], Math.fround(fixture.metadata.origin[i]));
  }
});

test('inputs authenticate real local source reads and disclose missing point-service detail', () => {
  const requests = fixture.metadata.requests;
  assert.equal(requests[0].sha256, '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b');
  assert.equal(requests.filter(r => r.url.endsWith('.airtile') && r.status === 200).length, 4);
  assert.ok(requests.every(r => r.url.startsWith('/')));
  if (!fixture.metadata.pointDetail) {
    assert.equal(fixture.metadata.pointStatus.status, 'unavailable');
    assert.ok(requests.some(r => r.url.startsWith('/world-data/') && r.status === 404));
  }
  for (const ray of fixture.metadata.rays) {
    assert.ok(Math.abs(Math.hypot(...ray.direction) - 1) < 1e-10);
  }
  for (const receiver of fixture.metadata.receivers.slice(0, 3)) {
    const downward = fixture.metadata.rays.filter(r => r.receiver === receiver.name).at(-1);
    assert.ok(Math.abs(downward.cpuResidentDistance - .005) < 1e-8);
  }
});

test('shared factory replaces both production mesh recipes without a browser dependency', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const prepare = app.slice(app.indexOf('async function prepareGameplayScene()'), app.indexOf('  terrainPatch = loadedPatch;'));
  assert.match(prepare, /EngineGlobalRelief\.createTerrainPatch\(/);
  assert.doesNotMatch(prepare, /createGeographicPatchAsync\(/);
});

test('GPU diagnostic keeps canonical composed roots and resident replacement live', async () => {
  const program = await buildCurrentEarthSurfaceProgram();
  assert.match(program.code, /fn intersectGravityBodyDistanceHit/);
  assert.match(program.code, /fn gravityBodySphereRootMasked/);
  assert.match(program.code, /fn intersectTerrainPatchLocalAt/);
  assert.deepEqual(program.bindGroups[0].entries.map(e => e.binding), [0, 16, 18]);
});

test('acceptance rejects stale absent records, missing replacement witness and CPU disagreements', () => {
  const metadata = { rays: [{ receiver: 'control:below-near-floor', index: 0, cpuResidentDistance: 1 }] };
  const valid = { resident: [{ ...metadata.rays[0], terrain: 1, body: 1, background: .984, masked: 1 }],
    absent: [{ ...metadata.rays[0], terrain: -1, body: .984, background: .984, masked: 0 }] };
  assert.equal(summarizeCurrentEarthSurfaceResults(metadata, valid).acceptancePassed, true);
  const stale = structuredClone(valid); stale.absent = stale.resident;
  assert.equal(summarizeCurrentEarthSurfaceResults(metadata, stale).acceptancePassed, false);
  const noMask = structuredClone(valid); noMask.resident[0].masked = 0;
  assert.equal(summarizeCurrentEarthSurfaceResults(metadata, noMask).acceptancePassed, false);
  const wrongCPU = structuredClone(valid); wrongCPU.resident[0].terrain = .95;
  assert.equal(summarizeCurrentEarthSurfaceResults(metadata, wrongCPU).acceptancePassed, false);
  const source = readFileSync(new URL('../tools/current-earth-surface-gpu.mjs', import.meta.url), 'utf8');
  assert.match(source, /for \(const mode of \['resident', 'absent'\]\) \{\s*device\.queue\.writeBuffer\(inputs\.get\('1:11'\), 0, poison\)/);
  assert.match(source, /assert\.equal\(report\.acceptancePassed, true/);
});
