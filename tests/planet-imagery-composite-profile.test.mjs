import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';
import { CASES, createCompositeFixture, fixtureManifest, composePublication,
  profileComposite, main } from '../tools/planet-imagery-composite-cpu-profile.mjs';

test('fixture defaults describe production-sized synthetic workload without running it', () => {
  const fixture = createCompositeFixture();
  assert.equal(fixture.width, 1024);
  assert.equal(fixture.height, 1024);
  assert.equal(fixture.parents.length, 4);
  assert.equal(fixture.details.length, 8);
  for (const layer of [...fixture.parents, ...fixture.details]) {
    assert.equal(layer.width, 512);
    assert.equal(layer.height, 512);
    assert.equal(layer.data.length, 512 * 512 * 4);
  }
  for (const layer of fixture.parents) {
    for (let i = 3; i < layer.data.length; i += 4) assert.equal(layer.data[i], 255);
  }
});

test('tiny fixture hashes are deterministic and seed-sensitive', () => {
  const options = { tileEdge: 4, atlasEdge: 17 };
  const a = fixtureManifest(createCompositeFixture(options));
  assert.deepEqual(a, fixtureManifest(createCompositeFixture(options)));
  assert.notDeepEqual(a, fixtureManifest(createCompositeFixture({ ...options, seed: 1 })));
  assert.equal(a.synthetic, true);
  assert.deepEqual(new Set(createCompositeFixture(options).details.flatMap(layer =>
    [...layer.data].filter((_, i) => i % 4 === 3))), new Set([0, 128, 255]));
});

test('16-row slicing matches actual monolithic compositor for all three cases', async () => {
  const fixture = createCompositeFixture({ tileEdge: 4, atlasEdge: 33 });
  for (const { detailCount } of CASES) {
    let clock = 0, yields = 0;
    const { data, timing } = await composePublication(fixture, detailCount,
      { now: () => clock++, schedule: async () => { yields++; } });
    const expected = composeGeographicImagery({ ...fixture,
      details: fixture.details.slice(0, detailCount) });
    assert.deepEqual(data, expected);
    assert.equal(yields, 3);
    assert.deepEqual(timing.batches.map(({ row, height }) => [row, height]),
      [[0, 16], [16, 16], [32, 1]]);
    assert.equal(timing.activeBatchMs, 6);
    assert.equal(timing.schedulerWaitMs, 3);
    assert.equal(timing.wholePublicationMs, 13);
    assert.match(timing.outputSha256, /^[a-f0-9]{64}$/);
  }
});

test('report retains raw warmups/measurements, source hashes and fixture protocol', async () => {
  const report = await profileComposite({ warmups: 2, measurements: 3,
    fixtureOptions: { tileEdge: 2, atlasEdge: 2 }, schedule: async () => {} });
  assert.deepEqual(report.cases.map(entry => entry.name), ['parent-only', '4details', '8details']);
  assert.equal(report.sources.length, 3);
  for (const source of report.sources) assert.match(source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(report.protocol.scheduler, 'injected');
  for (const entry of report.cases) {
    assert.deepEqual(entry.raw.map(run => run.phase),
      ['warmup', 'warmup', 'measurement', 'measurement', 'measurement']);
    assert.equal(new Set(entry.raw.map(run => run.outputSha256)).size, 1);
    assert.ok(entry.raw.every(run => run.batches.length === 1));
  }
  await assert.rejects(profileComposite({ warmups: 3 }), /warmups/);
  await assert.rejects(profileComposite({ measurements: 4 }), /measurements/);
});

test('CLI rejects existing output before starting a benchmark', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'air-composite-protocol-'));
  const path = join(directory, 'receipt.json');
  try {
    await writeFile(path, 'preserve');
    await assert.rejects(main([path]), { code: 'EEXIST' });
    assert.equal(await readFile(path, 'utf8'), 'preserve');
    await assert.rejects(main([]), /Usage/);
  } finally { await unlink(path); await rmdir(directory); }
});
