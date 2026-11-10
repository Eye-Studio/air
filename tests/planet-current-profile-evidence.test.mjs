import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unpackPlanetProfile, verifyPlanetProfile, sha256 } from '../tools/helpers/planet-current-profile-evidence.mjs';

const text = await readFile(new URL('../docs/evidence/planet-rgb-profile-20261110/profile.json.gz.base64', import.meta.url), 'utf8');
// Authenticate compressed bytes, independently of Git's text newline policy.
assert.equal(sha256(Buffer.from(text.trim(), 'base64')), 'ff02e543fbc456737b6b17c94b183e5e67788f93a381bedb5fbb66e6d110e6fc');
const { capsule, read } = unpackPlanetProfile(text);
const json = name => JSON.parse(read(name));
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};

test('bounded archive preserves exact original pins and explicit omitted readbacks', async () => {
  assert.ok(Buffer.byteLength(text) < 700000);
  for (const name of Object.keys(capsule.entries)) read(name);
  const report = json('probe/report.json');
  for (const [name, pin] of Object.entries(report.pins)) {
    const entry = capsule.entries['probe/' + name] ?? capsule.omitted['probe/' + name];
    assert.ok(entry, name);
    assert.deepEqual({ bytes: entry.bytes, sha256: entry.sha256 }, pin, name);
  }
  assert.ok(capsule.omitted['probe/scene-18.bin']);
  assert.deepEqual(await verifyPlanetProfile(read), capsule.summaries);
  assert.equal(json('probe/params.json').pointSampleFusion, true);
  const fixture = json('probe/fixture.json');
  assert.equal(fixture.realdata.reliefVersion, 3);
  assert.equal(fixture.realdata.pointDetail, true);
  assert.equal(fixture.realdata.pointStatus.status, 'ready');
  assert.equal(fixture.realdata.pointStatus.error, null);
  assert.equal(fixture.realdata.grid.spacing, 4);
  assert.equal(fixture.realdata.grid.cells, 256);
  const request = fixture.realdata.requests.find(r => r.url.endsWith('1072.bin'));
  assert.equal(request.status, 200); assert.equal(request.bytes, 1052676);
  assert.equal(request.sha256, 'c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1');
  assert.equal(report.width, 512); assert.equal(report.height, 320);
  assert.equal(json('probe/adapter.json').device, 'nvidia-geforce-rtx-3060-ti');
  assert.equal(read('stderr.log').length, 0);
  assert.equal(report.compiles.length, 12);
  assert.deepEqual(report.compiles, json('probe/compiles.json'));
  for (const c of report.compiles) assert.ok(c.ms > 0 && Number.isFinite(c.ms));
});

test('independent raw u64 decoder recomputes all frame and tiled-leaf statistics', () => {
  let buffers = 0;
  for (const [prefix, samples, warmup] of [['profile', 20, 4], ['queued-profile', 64, 16]]) {
    const rows = json(`probe/${prefix}.json`), seen = new Set();
    assert.equal(rows.length, samples * 4);
    const decoded = rows.map(row => {
      assert.ok(['resident', 'relief-only'].includes(row.terrain));
      assert.ok(Number.isInteger(row.sample) && row.sample >= 0 && row.sample < samples);
      assert.equal(typeof row.profile, 'boolean');
      assert.equal(row.warmup, row.sample < warmup);
      const name = `${prefix}-${row.terrain}-${row.sample}-${row.profile ? 'stages' : 'grouped'}.bin`;
      assert.equal(row.file, name); assert.ok(!seen.has(name)); seen.add(name);
      const bytes = read('probe/' + name); buffers++;
      const ticks = Array.from({ length: bytes.length / 8 }, (_, i) => bytes.readBigUInt64LE(i * 8));
      assert.equal(ticks.length, row.profile ? 48 : 2);
      assert.ok(ticks[1] > ticks[0]);
      const total = Number(ticks[1] - ticks[0]) / 1e6;
      assert.equal(total, row.totalMs);
      const sums = {};
      assert.equal(row.stages.length, row.profile ? 23 : 0);
      row.stages.forEach((stage, i) => {
        assert.equal(stage.begin, 2 + i * 2); assert.equal(stage.end, 3 + i * 2);
        const a = ticks[2 + i * 2], b = ticks[3 + i * 2];
        assert.ok(ticks[0] <= a && a <= b && b <= ticks[1]);
        if (i > 0) assert.ok(ticks[1 + i * 2] <= a);
        const ms = Number(b - a) / 1e6;
        assert.equal(ms, stage.ms);
        const expected = i === 0 ? 'primary' : i === 1 ? 'direct-tiled-light-transport'
          : i === 22 ? 'atmosphere' : 'specular-stage-specular' + ['Prepare', 'Expand', 'Lighting', 'SolarLighting', 'Compose'][(i - 2) % 5];
        assert.equal(stage.name, expected);
        sums[stage.name] = (sums[stage.name] ?? 0) + ms;
      });
      return { ...row, total, sums };
    });
    for (const summary of capsule.summaries[prefix].rows) {
      const retained = decoded.filter(r => r.terrain === summary.terrain && r.sample >= warmup);
      const grouped = retained.filter(r => !r.profile), profiled = retained.filter(r => r.profile);
      assert.equal(grouped.length, samples - warmup); assert.equal(profiled.length, samples - warmup);
      assert.equal(summary.groupedMedianMs, median(grouped.map(r => r.total)));
      assert.equal(summary.profiledMedianMs, median(profiled.map(r => r.total)));
      assert.equal(summary.observerRatio, summary.profiledMedianMs / summary.groupedMedianMs);
      for (const stage of summary.stages) assert.equal(stage.medianMs, median(profiled.map(r => r.sums[stage.name])));
      if (prefix === 'queued-profile') for (const [mode, values] of [['grouped', grouped], ['profiled', profiled]]) {
        const sorted = values.map(r => r.total).sort((a, b) => a - b), half = values.length / 2;
        assert.deepEqual(summary[mode + 'Distribution'], {
          minMs: sorted[0], p90Ms: sorted[Math.ceil(sorted.length * .9) - 1], maxMs: sorted.at(-1),
          firstHalfMedianMs: median(values.slice(0, half).map(r => r.total)),
          lastHalfMedianMs: median(values.slice(half).map(r => r.total)),
        });
      }
    }
  }
  assert.equal(buffers, 336);
  assert.equal(capsule.summaries['queued-profile'].rows[0].groupedMedianMs, 17.661952);
  assert.equal(capsule.summaries['queued-profile'].rows[1].groupedMedianMs, 17.268736);
});

test('verifier rejects altered timestamps, provenance, errors and incomplete sample sets', async () => {
  const altered = (name, transform) => key => key === name ? transform(read(key)) : read(key);
  for (const [name, transform] of [
    ['probe/source-root.json', b => Buffer.from(JSON.stringify({ ...JSON.parse(b), revision: 'stale' }))],
    ['probe/report.json', b => Buffer.from(JSON.stringify({ ...JSON.parse(b), errors: ['GPU validation failure'] }))],
    ['owner.json', b => Buffer.from(JSON.stringify({ ...JSON.parse(b), deadlineExpired: true }))],
    ['probe/queued-profile.json', b => Buffer.from(JSON.stringify(JSON.parse(b).slice(1)))],
    ['probe/queued-profile-resident-16-grouped.bin', b => { const bad = Buffer.from(b); bad.writeBigUInt64LE(0n, 8); return bad; }],
  ]) await assert.rejects(verifyPlanetProfile(altered(name, transform)));
});
