import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadPlanetMeshFixtureField } from './planet-mesh-seed-fixture.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';

const [assetRoot, output, ...extra] = process.argv.slice(2);
if (!assetRoot || !output || extra.length) throw Error('Expected existing asset root and new report');
const input = await loadPlanetMeshFixtureField({ assetRoot });
if (input.source.packetSha256 !== '32168675e507c0e122230b312d36a0cfa4726db3542f113c648470cfdd5164da') throw Error('Range-cost source identity');
const source = preparePolynomialReliefSource({ snapshot: snapshotMeshReliefSource(input.relief, { radius: input.source.radius }), generation: input.source.packetSha256 });
const meta = input.pointMetadata, domains = [];
for (const [name, x, y] of [['fade', 30.25, 30.25], ['interior', 255.25, 255.25]])
  for (let i = 0; i < 32; i++) {
    const u = x + (i % 8) / 10, v = y + Math.floor(i / 8) / 10;
    domains.push({ name, rectangle: { west: meta.origin[0] + meta.step[0] * u, east: meta.origin[0] + meta.step[0] * (u + 1.25),
      north: meta.origin[1] + meta.step[1] * v, south: meta.origin[1] + meta.step[1] * (v + 1.25) } });
  }
for (let i = 0; i < 32; i++) domains.push({ name: 'global', rectangle: { west: 10.08 + i * .0001, east: 10.09 + i * .0001, south: 10.08, north: 10.09 } });
const legacy = r => {
  const partition = source.partition(r);
  return { minimumHeight: Math.min(...partition.fragments.map(f => f.interpolation.minimumHeight)),
    maximumHeight: Math.max(...partition.fragments.map(f => f.interpolation.maximumHeight)), fragments: partition.fragments.length };
};
let checks = 0, omittedPointFailures = 0, widestExtraMeters = 0;
for (const { rectangle: r } of domains) {
  const old = legacy(r), next = source.queryHeightRange(r);
  if (next.fragments !== old.fragments || next.minimumHeight > old.minimumHeight || next.maximumHeight < old.maximumHeight) throw Error('Range-only enclosure excludes prior interval: ' + JSON.stringify({ r, old, next }));
  widestExtraMeters = Math.max(widestExtraMeters, old.minimumHeight - next.minimumHeight, next.maximumHeight - old.maximumHeight);
  for (let y = 0; y <= 4; y++) for (let x = 0; x <= 4; x++) {
    const lat = r.south + (r.north - r.south) * y / 4, lon = r.west + (r.east - r.west) * x / 4;
    const actual = input.relief.sampleHeight(lat, lon);
    if (!Number.isFinite(actual) || actual < next.minimumHeight || actual > next.maximumHeight) throw Error('Range-only actual source containment');
    if (Math.abs(actual - input.relief.parentRelief.sampleHeight(lat, lon)) > .02) omittedPointFailures++;
    checks++;
  }
}
if (!omittedPointFailures) throw Error('No discriminating actual point source');
let checksum = 0;
const measure = fn => {
  const started = performance.now();
  for (const { rectangle } of domains) { const r = fn(rectangle); checksum += r.minimumHeight + r.maximumHeight; }
  return performance.now() - started;
};
measure(legacy); measure(r => source.queryHeightRange(r));
const pairs = [];
for (let i = 0; i < 6; i++) {
  let oldMs, rangeMs;
  if (i % 2 === 0) { oldMs = measure(legacy); rangeMs = measure(r => source.queryHeightRange(r)); }
  else { rangeMs = measure(r => source.queryHeightRange(r)); oldMs = measure(legacy); }
  pairs.push({ order: i % 2 === 0 ? 'legacy/range' : 'range/legacy', oldMs, rangeMs });
}
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const oldMedianMs = median(pairs.map(p => p.oldMs)), rangeMedianMs = median(pairs.map(p => p.rangeMs));
const report = { status: 'PASS', source: input.source, domains: domains.length, checks, omittedPointFailures, widestExtraMeters,
  pairs, oldMedianMs, rangeMedianMs, ratio: rangeMedianMs / oldMedianMs, checksum,
  scope: 'Paired same-process CPU range queries only; not whole LOD preparation, GPU, startup or game FPS' };
await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
